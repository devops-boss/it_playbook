'use client';

import * as React from 'react';
import Link from 'next/link';
import { IconAlertTriangle, IconLogin, IconRefresh } from '@tabler/icons-react';
import { Button } from '@/components/ui/button';

interface StartupRecoveryProps {
  title?: string;
  body?: string;
  detail?: string;
  onRetry?: () => void;
}

/**
 * Safe recovery screen rendered inside RootLayout whenever session lookup
 * or startup layout initialization fails transiently.
 */
export function StartupRecovery({
  title = 'Unable to load your workspace',
  body =
    'A temporary error occurred while verifying your session or loading application data. Try refreshing the page, or sign in again.',
  detail,
  onRetry,
}: StartupRecoveryProps) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-16">
      <div className="w-full max-w-md text-center">
        <span className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <IconAlertTriangle className="h-5 w-5" />
        </span>

        <h1 className="text-base font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{body}</p>
        {detail && (
          <p className="mt-2 rounded border border-border/60 bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground break-words">
            {detail}
          </p>
        )}

        <div className="mt-6 flex items-center justify-center gap-2">
          <Button
            size="sm"
            className="gap-1.5"
            onClick={() => {
              if (onRetry) {
                onRetry();
              } else {
                window.location.reload();
              }
            }}
          >
            <IconRefresh className="h-3.5 w-3.5" />
            Try again
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" asChild>
            <Link href="/login">
              <IconLogin className="h-3.5 w-3.5" />
              Sign in again
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
