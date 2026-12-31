import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireSuperAdmin } from "../middleware/auth";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import type { ActivityDto, AdminUserDto, DepartmentDto, MembershipDto, RoleDto } from "@sfb/shared";
import type { Department as PrismaDepartment, Role as PrismaRole, User as PrismaUser } from "@prisma/client";

import { logActivity } from "../lib/activity";
import { NO_TWO_FACTOR } from "../lib/twoFactor";
import { createUser, findUserByEmail, hashPassword, newUserSchema, revokeSessions } from "../lib/users";
export const adminRouter = Router();
adminRouter.use(requireAuth, requireSuperAdmin);

function toDepartmentDto(d: PrismaDepartment): DepartmentDto {
  return { id: d.id, name: d.name, createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString() };
}

function toRoleDto(r: PrismaRole): RoleDto {
  return {
    id: r.id,
    name: r.name,
    canView: r.canView,
    canCreate: r.canCreate,
    canEdit: r.canEdit,
    canDelete: r.canDelete,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function toUserDto(u: PrismaUser): AdminUserDto {
  return { id: u.id, name: u.name, email: u.email, isSuperAdmin: u.isSuperAdmin, active: !u.deactivatedAt, twoFactor: Boolean(u.totpSecret) };
}

// --- Activity log ------------------------------------------------------------

const ACTIVITY_PAGE_SIZE = 50;

adminRouter.get(
  "/activity",
  asyncHandler(async (req, res) => {
    const query = z
      .object({ search: z.string().trim().max(200).optional(), page: z.coerce.number().int().min(1).default(1) })
      .parse(req.query);
    const contains = { contains: query.search ?? "", mode: "insensitive" as const };
    const where = query.search
      ? { OR: [{ actorName: contains }, { actorEmail: contains }, { action: contains }, { detail: contains }] }
      : {};
    const [total, rows] = await Promise.all([
      prisma.activityLog.count({ where }),
      prisma.activityLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * ACTIVITY_PAGE_SIZE,
        take: ACTIVITY_PAGE_SIZE,
      }),
    ]);
    const entries: ActivityDto[] = rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      actorName: r.actorName,
      actorEmail: r.actorEmail,
      action: r.action,
      detail: r.detail,
    }));
    res.json({ entries, total, pageSize: ACTIVITY_PAGE_SIZE });
  }),
);

// --- Departments -----------------------------------------------------------

const departmentSchema = z.object({ name: z.string().trim().min(1).max(120) });

adminRouter.get(
  "/departments",
  asyncHandler(async (_req, res) => {
    const departments = await prisma.department.findMany({ orderBy: { name: "asc" } });
    res.json({ departments: departments.map(toDepartmentDto) });
  }),
);

adminRouter.post(
  "/departments",
  asyncHandler(async (req, res) => {
    const body = departmentSchema.parse(req.body);
    const existing = await prisma.department.findUnique({ where: { name: body.name } });
    if (existing) throw new HttpError(409, "A department with that name already exists");
    const department = await prisma.department.create({ data: { name: body.name } });
    await logActivity(req.userId!, "Added department", department.name);
    res.status(201).json({ department: toDepartmentDto(department) });
  }),
);

adminRouter.patch(
  "/departments/:id",
  asyncHandler(async (req, res) => {
    const body = departmentSchema.parse(req.body);
    const department = await prisma.department.update({ where: { id: req.params.id }, data: { name: body.name } });
    await logActivity(req.userId!, "Renamed department", department.name);
    res.json({ department: toDepartmentDto(department) });
  }),
);

adminRouter.delete(
  "/departments/:id",
  asyncHandler(async (req, res) => {
    const department = await prisma.department.delete({ where: { id: req.params.id } });
    await logActivity(req.userId!, "Deleted department", department.name);
    res.status(204).send();
  }),
);

// --- Roles -------------------------------------------------------------------

const roleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  canView: z.boolean(),
  canCreate: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
});

adminRouter.get(
  "/roles",
  asyncHandler(async (_req, res) => {
    const roles = await prisma.role.findMany({ orderBy: { name: "asc" } });
    res.json({ roles: roles.map(toRoleDto) });
  }),
);

adminRouter.post(
  "/roles",
  asyncHandler(async (req, res) => {
    const body = roleSchema.parse(req.body);
    const existing = await prisma.role.findUnique({ where: { name: body.name } });
    if (existing) throw new HttpError(409, "A role with that name already exists");
    const role = await prisma.role.create({ data: body });
    await logActivity(req.userId!, "Added role", role.name);
    res.status(201).json({ role: toRoleDto(role) });
  }),
);

adminRouter.patch(
  "/roles/:id",
  asyncHandler(async (req, res) => {
    const body = roleSchema.partial().parse(req.body);
    const role = await prisma.role.update({ where: { id: req.params.id }, data: body });
    await logActivity(req.userId!, "Changed role", role.name);
    res.json({ role: toRoleDto(role) });
  }),
);

adminRouter.delete(
  "/roles/:id",
  asyncHandler(async (req, res) => {
    const role = await prisma.role.delete({ where: { id: req.params.id } });
    await logActivity(req.userId!, "Deleted role", role.name);
    res.status(204).send();
  }),
);

// --- Users -------------------------------------------------------------------
// There is no public sign-up: an administrator creates each account.

adminRouter.post(
  "/users",
  asyncHandler(async (req, res) => {
    const body = newUserSchema.parse(req.body);
    const u = await createUser(body);
    await logActivity(req.userId!, "Added user", u.email);
    res.status(201).json({ user: toUserDto(u) });
  }),
);

adminRouter.get(
  "/users",
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({ orderBy: { name: "asc" } });
    res.json({ users: users.map(toUserDto) });
  }),
);

const updateUserSchema = newUserSchema
  .partial()
  .extend({ isSuperAdmin: z.boolean().optional(), active: z.boolean().optional(), resetTwoFactor: z.boolean().optional() });

// Accounts are deactivated rather than deleted, so their forms and approval
// history stay intact.
adminRouter.patch(
  "/users/:id",
  asyncHandler(async (req, res) => {
    const body = updateUserSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user) throw new HttpError(404, "User not found");

    // Barring these on your own account also means an admin always remains.
    if (user.id === req.userId) {
      if (body.active === false) throw new HttpError(400, "You can't deactivate your own account");
      if (body.isSuperAdmin === false) throw new HttpError(400, "You can't remove your own admin access");
      if (body.password) throw new HttpError(400, "Change your own password from your account page");
      if (body.resetTwoFactor) throw new HttpError(400, "Turn off your own 2FA from your account page");
    }
    if (body.email) {
      const other = await findUserByEmail(body.email);
      if (other && other.id !== user.id) throw new HttpError(409, "An account with that email already exists");
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        name: body.name,
        email: body.email?.toLowerCase(),
        isSuperAdmin: body.isSuperAdmin,
        ...(body.password ? { passwordHash: await hashPassword(body.password) } : {}),
        ...(body.resetTwoFactor ? NO_TWO_FACTOR : {}),
        ...(body.active === undefined ? {} : { deactivatedAt: body.active ? null : (user.deactivatedAt ?? new Date()) }),
      },
    });
    if (body.password || body.active === false || body.resetTwoFactor) await revokeSessions(user.id);

    const changes = [
      body.name !== undefined && body.name !== user.name && "name",
      updated.email !== user.email && "email",
      updated.isSuperAdmin !== user.isSuperAdmin && (updated.isSuperAdmin ? "made admin" : "admin removed"),
      body.password && "password reset",
      body.resetTwoFactor && "2FA reset",
      body.active === false && !user.deactivatedAt && "deactivated",
      body.active === true && user.deactivatedAt && "reactivated",
    ].filter(Boolean);
    if (changes.length) await logActivity(req.userId!, "Changed user", `${updated.email}: ${changes.join(", ")}`);
    res.json({ user: toUserDto(updated) });
  }),
);

// --- Memberships (assign a user to a department with a role) ----------------

const membershipSchema = z.object({
  userId: z.string(),
  departmentId: z.string(),
  roleId: z.string(),
});

adminRouter.get(
  "/memberships",
  asyncHandler(async (_req, res) => {
    const memberships = await prisma.membership.findMany({
      include: { user: true, department: true, role: true },
      orderBy: { createdAt: "desc" },
    });
    const dtos: MembershipDto[] = memberships.map((m) => ({
      id: m.id,
      userId: m.userId,
      userName: m.user.name,
      userEmail: m.user.email,
      departmentId: m.departmentId,
      departmentName: m.department.name,
      roleId: m.roleId,
      roleName: m.role.name,
      createdAt: m.createdAt.toISOString(),
    }));
    res.json({ memberships: dtos });
  }),
);

adminRouter.post(
  "/memberships",
  asyncHandler(async (req, res) => {
    const body = membershipSchema.parse(req.body);
    const [user, department, role] = await Promise.all([
      prisma.user.findUnique({ where: { id: body.userId } }),
      prisma.department.findUnique({ where: { id: body.departmentId } }),
      prisma.role.findUnique({ where: { id: body.roleId } }),
    ]);
    if (!user || !department || !role) throw new HttpError(404, "User, department, or role not found");

    const existing = await prisma.membership.findUnique({
      where: { userId_departmentId_roleId: { userId: body.userId, departmentId: body.departmentId, roleId: body.roleId } },
    });
    if (existing) throw new HttpError(409, "That user already holds this role in this department");

    const membership = await prisma.membership.create({
      data: body,
      include: { user: true, department: true, role: true },
    });
    const dto: MembershipDto = {
      id: membership.id,
      userId: membership.userId,
      userName: membership.user.name,
      userEmail: membership.user.email,
      departmentId: membership.departmentId,
      departmentName: membership.department.name,
      roleId: membership.roleId,
      roleName: membership.role.name,
      createdAt: membership.createdAt.toISOString(),
    };
    await logActivity(req.userId!, "Assigned role", `${dto.userEmail}: ${dto.roleName} in ${dto.departmentName}`);
    res.status(201).json({ membership: dto });
  }),
);

adminRouter.delete(
  "/memberships/:id",
  asyncHandler(async (req, res) => {
    const m = await prisma.membership.delete({
      where: { id: req.params.id },
      include: { user: true, role: true, department: true },
    });
    await logActivity(req.userId!, "Removed role", `${m.user.email}: ${m.role.name} in ${m.department.name}`);
    res.status(204).send();
  }),
);
