/**
 * Staff-provided source link, styled as the last card in the trusted spec
 * sheet. Only http(s) URLs become anchors, so a malformed stored value
 * degrades to nothing instead of emitting a `javascript:` href.
 */
export function ProductSpecReference({
  referenceUrl,
  label,
  sourceLabel,
}: {
  referenceUrl: string | null;
  label: string;
  sourceLabel: string;
}) {
  if (!referenceUrl || !/^https?:\/\//i.test(referenceUrl)) return null;

  return (
    <div className="mt-4 rounded-md border border-border/70 bg-background/40 p-4">
      <h3 className="type-card-heading flex items-center gap-2 text-foreground">
        <span
          className="inline-block h-4 w-1 rounded-full bg-[#00a0e9]"
          aria-hidden
        />
        {label}
      </h3>
      <dl className="mt-2 divide-y divide-border">
        <div className="grid grid-cols-2 items-baseline gap-4 py-2.5">
          <dt className="type-body-sm text-muted-foreground">{sourceLabel}</dt>
          <dd className="type-body break-all text-right text-foreground">
            <a
              href={referenceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#00a0e9] hover:underline"
            >
              {referenceUrl}
            </a>
          </dd>
        </div>
      </dl>
    </div>
  );
}
