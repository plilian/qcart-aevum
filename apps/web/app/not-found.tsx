import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center px-5 text-center">
      <p className="text-sm font-semibold text-brand-700">404</p>
      <h1 className="mt-2 text-3xl font-bold">Page not found</h1>
      <p className="mt-2 text-muted">The page you’re looking for doesn’t exist or was moved.</p>
      <Link href="/" className="mt-6 inline-flex h-10 items-center rounded-xl bg-brand-700 px-4 text-sm font-semibold text-white">Back to home</Link>
    </div>
  );
}
