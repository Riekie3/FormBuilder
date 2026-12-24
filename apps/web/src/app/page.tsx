import { redirect } from "next/navigation";

// An internal tool: no landing page. The dashboard sends anyone who isn't
// signed in to the login screen.
export default function HomePage() {
  redirect("/dashboard");
}
