import clsx from "clsx";
import Image from "next/image";

const SIZES = {
  sm: { box: "size-8 text-xs", px: 32 },
  md: { box: "size-10 text-sm", px: 40 },
  lg: { box: "size-12 text-base", px: 48 },
  xl: { box: "size-20 text-2xl", px: 80 },
} as const;

/** Round profile picture, or the person's initials when there is no picture. */
export function Avatar({
  name,
  initials,
  src,
  size = "sm",
  className,
}: {
  name: string;
  initials: string;
  src: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const s = SIZES[size];
  return (
    <span
      className={clsx(
        "relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-brand-500 to-brand-600 font-semibold text-white",
        s.box,
        className,
      )}
    >
      {src ? (
        // Served by an authenticated route, so Next's image optimiser is bypassed.
        <Image src={src} alt={`Profile picture of ${name}`} width={s.px} height={s.px} unoptimized className="size-full object-cover" />
      ) : (
        <span aria-hidden>{initials}</span>
      )}
    </span>
  );
}
