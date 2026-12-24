import { LogOut } from "lucide-react";
import { getSession } from "@/lib/auth";
import { displayName } from "@/lib/ops/format";
import { logout } from "@/app/login/actions";

export async function UserBadge() {
  const session = await getSession();
  if (!session) return null;
  const name = displayName(session.user);
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-zinc-200 bg-white p-2">
      <span className="flex size-8 items-center justify-center rounded-full bg-emerald-100 text-[13px] font-semibold text-emerald-800">{name.charAt(0)}</span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[13px] font-medium text-zinc-900">{name}</p>
        <p className="text-[11px] text-zinc-500">NDR desk</p>
      </div>
      <form action={logout}>
        <button type="submit" className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900" title="Sign out" aria-label="Sign out">
          <LogOut className="size-4" />
        </button>
      </form>
    </div>
  );
}

export function UserBadgeSkeleton() {
  return <div className="h-[50px] animate-pulse rounded-lg border border-zinc-200 bg-white" />;
}
