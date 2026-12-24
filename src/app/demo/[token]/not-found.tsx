import Link from "next/link";

export default function JudgeNotFound() {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="max-w-sm rounded-lg border border-line bg-surface p-6 text-center">
        <p className="text-[15px] font-semibold text-ink">This demo link isn&apos;t valid</p>
        <p className="mt-2 text-[13px] text-ink-3">Judge mode only opens chats started from the simulator. Start a new one from the home page.</p>
        <Link href="/#simulate" className="mt-5 inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-hover">
          Simulate a customer
        </Link>
      </div>
    </div>
  );
}
