"use client";

import { useRef, useState } from "react";
import { useDrag, useDrop } from "react-dnd";
import { ChevronDown, ChevronUp, Copy, GripVertical, Trash2 } from "lucide-react";
import type { FieldDto, FieldType } from "@sfb/shared";
import { dropSide, type DropSide } from "@/lib/dropPosition";
import type { SelectModifiers } from "@/hooks/useFormBuilder";
import { FormFieldRenderer } from "@/components/FormFieldRenderer";
import { widthSpanClass } from "@/lib/fieldWidth";
import { FIELD_TYPE_ICONS } from "./fieldIcons";
import { DND_TYPES } from "./FieldPalette";

interface DragItem {
  id: string;
  index: number;
}

interface Props {
  field: FieldDto;
  index: number;
  selected: boolean;
  onSelect: (modifiers: SelectModifiers) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMove: (dragIndex: number, hoverIndex: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  // A new field dragged from the palette and dropped beside this one.
  onInsert: (type: FieldType, index: number) => void;
  // The keyboard/button alternative to drag-to-reorder — no pointer
  // precision needed, and (unlike drag) fully exercisable by a screen
  // reader or anything else that can't perform a drag gesture.
  onMoveUp: () => void;
  onMoveDown: () => void;
  isFirst: boolean;
  isLast: boolean;
}

export function FieldItem({
  field,
  index,
  selected,
  onSelect,
  onDuplicate,
  onDelete,
  onMove,
  onDragStart,
  onDragEnd,
  onInsert,
  onMoveUp,
  onMoveDown,
  isFirst,
  isLast,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const Icon = FIELD_TYPE_ICONS[field.type];

  const [{ isDragging }, drag] = useDrag(
    () => ({
      type: DND_TYPES.CANVAS_FIELD,
      item: (): DragItem => {
        onDragStart();
        return { id: field.id, index };
      },
      end: () => onDragEnd(),
      collect: (monitor) => ({ isDragging: monitor.isDragging() }),
    }),
    [field.id, index, onDragStart, onDragEnd],
  );

  const fullWidth = (field.config.width ?? "full") === "full";
  const [insertSide, setInsertSide] = useState<DropSide>("before");

  const [{ isPaletteOver }, drop] = useDrop<DragItem & { fieldType: FieldType }, object, { isPaletteOver: boolean }>(
    () => ({
      accept: [DND_TYPES.CANVAS_FIELD, DND_TYPES.PALETTE_FIELD],
      hover(item, monitor) {
        const pointer = monitor.getClientOffset();
        if (!ref.current || !pointer) return;
        const side = dropSide(ref.current.getBoundingClientRect(), pointer, fullWidth);
        if (monitor.getItemType() === DND_TYPES.PALETTE_FIELD) {
          setInsertSide(side);
          return;
        }
        // Reorder only once the pointer crosses the middle, to avoid flicker.
        if (item.index === index) return;
        if (item.index < index && side === "before") return;
        if (item.index > index && side === "after") return;
        onMove(item.index, index);
        item.index = index;
      },
      drop(item, monitor) {
        if (monitor.getItemType() !== DND_TYPES.PALETTE_FIELD) return undefined;
        const pointer = monitor.getClientOffset();
        const side = ref.current && pointer ? dropSide(ref.current.getBoundingClientRect(), pointer, fullWidth) : "after";
        onInsert(item.fieldType, side === "after" ? index + 1 : index);
        // A result tells the canvas the drop is already handled.
        return {};
      },
      collect: (monitor) => ({
        isPaletteOver: monitor.isOver() && monitor.getItemType() === DND_TYPES.PALETTE_FIELD,
      }),
    }),
    [index, fullWidth, onMove, onInsert],
  );

  drag(drop(ref));

  return (
    <div
      ref={ref}
      onClick={(e) => onSelect({ ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey })}
      className={`group relative cursor-pointer rounded-xl border bg-white p-4 shadow-sm transition dark:bg-slate-900 ${widthSpanClass(field.config.width)} ${
        selected ? "border-brand-400 ring-2 ring-brand-100 dark:ring-brand-900" : "border-slate-200 dark:border-slate-800"
      } ${isDragging ? "!border-2 !border-dashed !border-brand-500 !bg-brand-50 opacity-60 dark:!bg-brand-950/30" : ""}`}
    >
      {isPaletteOver && (
        <div
          data-testid="insert-guide"
          className={`pointer-events-none absolute z-10 rounded-full bg-brand-500 ${
            fullWidth
              ? `inset-x-0 h-1 ${insertSide === "before" ? "-top-2" : "-bottom-2"}`
              : `inset-y-0 w-1 ${insertSide === "before" ? "-left-2" : "-right-2"}`
          }`}
        />
      )}
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
          <GripVertical size={14} className="cursor-grab" />
          <Icon size={14} />
        </div>
        <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMoveUp();
            }}
            disabled={isFirst}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:pointer-events-none disabled:opacity-30 dark:hover:bg-slate-800"
            aria-label="Move field up"
            title="Move up"
          >
            <ChevronUp size={14} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMoveDown();
            }}
            disabled={isLast}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:pointer-events-none disabled:opacity-30 dark:hover:bg-slate-800"
            aria-label="Move field down"
            title="Move down"
          >
            <ChevronDown size={14} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDuplicate();
            }}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Duplicate field"
          >
            <Copy size={14} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
            aria-label="Delete field"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
      <div className="pointer-events-none">
        <FormFieldRenderer field={field} value="" onChange={() => {}} disabled />
      </div>
    </div>
  );
}
