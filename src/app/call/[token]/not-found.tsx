import Link from "next/link";

export default function CallNotFound() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#0b0b12] p-6 text-white">
      <div className="max-w-sm text-center">
        <p className="text-base font-semibold">This call link isn&apos;t valid</p>
        <p className="mt-2 text-sm text-white/60">It may have expired. If you need help with a delivery, reply to the latest message from Dellivery and our support team will pick it up.</p>
        <Link href="/" className="mt-5 inline-block text-sm font-medium text-indigo-300">
          Go to Dellivery
        </Link>
      </div>
    </div>
  );
}
