import { EmeraldAppShell, type AppShellProps } from "./emerald/EmeraldAppShell";

export function Layout(props: AppShellProps) {
  return <EmeraldAppShell {...props} />;
}
