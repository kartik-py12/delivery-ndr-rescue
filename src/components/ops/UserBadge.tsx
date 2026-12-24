import { LogOut } from "lucide-react";
import { getSession } from "@/lib/auth";
import { displayName } from "@/lib/ops/format";
import { logout } from "@/app/login/actions";

// Roles from the client brief: Ritu runs ops, Fatima leads the NDR desk.
const ROLES: Record<string, string> = { ritu: "Ops head", fatima: "NDR desk lead" };

export async function UserBadge() {
  const session = await getSession();
  if (!session) return null;
  const name = displayName(session.user);
  return (
    <div className="flex items-center gap-2.5 rounded-md border border-line bg-surface p-1.5 pl-2">
      <span className="flex size-7 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-text" aria-hidden>
        {name.charAt(0)}
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[13px] font-medium text-ink">{name}</p>
        <p className="truncate text-[11px] text-ink-3">{ROLES[session.user] ?? "NDR desk"}</p>
      </div>
      <form action={logout}>
        <button type="submit" className="rounded-md p-1.5 text-ink-3 hover:bg-subtle hover:text-ink" title="Sign out" aria-label="Sign out">
          <LogOut className="size-3.5" />
        </button>
      </form>
    </div>
  );
}

export function UserBadgeSkeleton() {
  return <div className="skeleton h-[44px] rounded-md" />;
}
