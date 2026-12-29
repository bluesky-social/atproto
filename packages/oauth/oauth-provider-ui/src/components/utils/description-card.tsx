import { useLingui } from '@lingui/react/macro'
import {
  CircleQuestionMarkIcon,
  OctagonAlertIcon,
  TriangleAlertIcon,
} from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'
import { DialogShell } from '#/components/dialogs/dialog-shell.tsx'
import { Button } from '#/components/ui/button.tsx'
import type { PermissionLevel } from '#/lib/permission-level.ts'
import type { Override } from '#/lib/util.ts'
import { cn } from '#/lib/utils.ts'

export type DescriptionCardProps = Override<
  HTMLAttributes<HTMLDivElement>,
  {
    hint?: string
    image: ReactNode
    title: ReactNode
    description?: ReactNode
    append?: ReactNode
    children?: ReactNode
    extra?: ReactNode
    level?: PermissionLevel
    /** Why the level is raised, in one short line. Ignored at `default`. */
    warning?: ReactNode
  }
>

// @NOTE Severity lives on the row rather than in a notice beside the list, so
// the warning stays next to the access it is about. Colour means severity and
// nothing else: every row's icon sits in the same disc, tinted only when its
// level is raised.
const discStyles: Record<PermissionLevel, string> = {
  default: 'bg-muted text-foreground ring-border',
  caution: 'bg-warning/15 text-warning ring-warning/40',
  danger: 'bg-destructive/12 text-destructive ring-destructive/40',
}

const warningStyles: Record<PermissionLevel, string> = {
  default: '',
  caution: 'text-warning',
  danger: 'text-destructive',
}

export function DescriptionCard({
  hint,
  image,
  title,
  description,
  append,
  children,
  extra,
  level = 'default',
  warning,

  // HTMLDivElement
  ...attrs
}: DescriptionCardProps) {
  const { t } = useLingui()
  const WarningIcon = level === 'danger' ? OctagonAlertIcon : TriangleAlertIcon

  return (
    <div {...attrs}>
      <div className="flex items-start gap-3">
        <div
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-full ring-1 [&_svg]:size-4.5',
            discStyles[level],
          )}
          aria-hidden
        >
          {image}
        </div>

        <div className="flex min-w-0 flex-1 flex-col pt-px">
          <h3 className="leading-snug">{title}</h3>
          {description && (
            <p className="text-muted-foreground text-sm leading-snug">
              {description}
            </p>
          )}
          {warning && level !== 'default' && (
            <p
              className={cn(
                'mt-1 flex items-start gap-1.5 text-sm leading-snug font-medium',
                warningStyles[level],
              )}
            >
              <WarningIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{warning}</span>
            </p>
          )}
        </div>

        <div className="flex shrink-0 grow-0 items-center justify-center self-center">
          {append}
          {!!children && (
            <DialogShell
              title={title}
              trigger={
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground rounded-full"
                  aria-label={hint ?? t`Expand details`}
                  aria-haspopup="dialog"
                >
                  <CircleQuestionMarkIcon className="size-4" aria-hidden />
                </Button>
              }
            >
              <div className="text-muted-foreground text-sm">{children}</div>
              {extra}
            </DialogShell>
          )}
        </div>
      </div>
    </div>
  )
}
