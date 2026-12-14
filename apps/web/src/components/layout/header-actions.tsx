import { useAllModules } from "@/app/modules";

/** Core actions stay available in the full-screen editor as well as both app frames. */
export function HeaderActions({ compact = false }: { compact?: boolean }) {
  return useAllModules().map((module) => {
    if (!module.core || !module.headerAction) return null;
    const Action = module.headerAction;
    return <Action key={module.id} compact={compact} />;
  });
}
