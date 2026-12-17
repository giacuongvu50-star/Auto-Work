import { useEffect, useState, type ReactNode } from "react";

/** Start a workspace only when first opened; hide it without interrupting its work. */
export default function RetainedView({
  active,
  className,
  children,
}: {
  active: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(active);
  useEffect(() => { if (active) setOpened(true); }, [active]);
  return <div hidden={!active} className={className}>{active || opened ? children : null}</div>;
}
