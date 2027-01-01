import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded text-[12px] font-medium whitespace-nowrap transition-colors outline-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  {
    variants: {
      variant: {
        // Keyboard focus reuses the hover treatment instead of a ring: the
        // shell has no outlines anywhere (index.css).
        default: "bg-accent text-accent-ink hover:bg-accent-strong focus-visible:brightness-110",
        destructive: "bg-danger text-white hover:bg-danger/90 focus-visible:brightness-110",
        "destructive-outline":
          "border border-danger/35 bg-transparent text-danger hover:bg-danger-soft focus-visible:bg-danger-soft",
        outline:
          "border border-subtle-strong bg-surface text-primary hover:bg-hover focus-visible:bg-hover",
        secondary: "bg-surface-2 text-primary hover:bg-hover focus-visible:bg-hover",
        ghost: "text-primary hover:bg-hover focus-visible:bg-hover",
        link: "text-accent-fg underline-offset-4 hover:underline focus-visible:underline",
      },
      size: {
        default: "h-8 px-3 text-[12px] has-[>svg]:px-2.5",
        xs: "h-6 gap-1 rounded px-2 text-[11px] has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1.5 rounded px-2.5 text-[11.5px] has-[>svg]:px-2",
        lg: "h-9 rounded px-4 text-[13px]",
        icon: "size-7",
        "icon-xs": "size-6 rounded [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-7",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
