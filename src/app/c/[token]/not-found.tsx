import Link from "next/link";

export default function ChatNotFound() {
  return (
    <div className="wa-wallpaper flex min-h-dvh items-center justify-center p-6">
      <div className="max-w-sm rounded-2xl bg-white p-6 text-center shadow-lg">
        <p className="text-base font-semibold text-zinc-900">This chat link isn&apos;t valid</p>
        <p className="mt-2 text-sm text-zinc-500">It may have expired. If you need help with a delivery, reply to the latest message from Dellivery and our support team will pick it up.</p>
        <Link href="/" className="mt-5 inline-block text-sm font-medium text-wa-teal">
          Go to dellivery
        </Link>
      </div>
    </div>
  );
}
