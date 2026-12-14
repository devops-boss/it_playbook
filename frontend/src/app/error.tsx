'use client';

import * as React from 'react';
import { StartupRecovery } from '@/components/layout/startup-recovery';

/**
 * Root-segment error boundary for routes outside the `(app)` group
 * (such as `/login`), keeping recovery inside RootLayout instead of
 * falling all the way back to `global-error.tsx`.
 */
export default function RootSegmentError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <StartupRecovery
      title="This page could not be loaded"
      body="Something went wrong while loading this page. Try again, or return to sign in."
      onRetry={() => reset()}
    />
  );
}
