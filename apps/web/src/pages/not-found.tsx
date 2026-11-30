import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-muted-foreground text-sm font-medium">404</p>
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="text-muted-foreground text-sm">
        The page you opened does not exist or has been moved.
      </p>
      <Link to="/" className="text-primary text-sm font-medium underline-offset-4 hover:underline">
        Go to the home page
      </Link>
    </div>
  );
}
