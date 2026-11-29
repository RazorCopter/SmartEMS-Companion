import type { ReactNode } from "react";
import { EmeraldPageHeader } from "../emerald/EmeraldChrome";

interface Props {
  title: string;
  subtitle?: string;
  badges?: ReactNode;
  actions?: ReactNode;
}

export function PageHeader({ title, subtitle, badges, actions }: Props) {
  return (
    <EmeraldPageHeader
      title={title}
      subtitle={subtitle}
      badges={badges}
      actions={actions}
    />
  );
}
