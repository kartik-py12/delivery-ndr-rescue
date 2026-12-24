import { redirect } from "next/navigation";

// Brand settings moved into the DIY rules editor, which adds versions, templates and guardrails.
export default function BrandsPage() {
  redirect("/ops/rules");
}
