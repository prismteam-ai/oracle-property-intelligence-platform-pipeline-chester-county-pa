import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function PageLoading() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-4 w-full max-w-xl" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

export function PageError({
  title,
  detail,
  url,
}: {
  title: string;
  detail: string;
  url?: string;
}) {
  return (
    <section className="flex flex-col gap-4">
      <h1 className="explorer-h1">{title}</h1>
      <Alert variant="destructive">
        <AlertTitle>Error</AlertTitle>
        <AlertDescription>{detail}</AlertDescription>
      </Alert>
      {url ? (
        <p className="text-sm text-muted-foreground">
          Source:{" "}
          <a className="underline underline-offset-4" href={url}>
            {url}
          </a>
        </p>
      ) : null}
    </section>
  );
}

export function Meta({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <p className={cn("text-sm text-muted-foreground", className)}>{children}</p>;
}
