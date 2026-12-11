import { useState } from "react";
import { toast } from "sonner";
import { MODULE_REQUIRES, type ModuleId, type ModuleState } from "@hub/shared/api/modules";
import { Page, PageHeader } from "@/ui/components/page";
import { Card, CardContent } from "@/ui/components/card";
import { ConfirmDialog } from "@/ui/components/confirm-dialog";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/ui/components/item";
import { ErrorState, LoadingState } from "@/ui/components/states";
import { Switch } from "@/ui/components/switch";
import { useAllModules, type SwitchableModule } from "@/app/modules";
import { useLocale, useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useEnableModule, useModuleStates } from "./api";
import { modulesMessages } from "./modules-messages";

function ModuleRow(props: {
  module: SwitchableModule;
  state: ModuleState;
  nameOf: (id: ModuleId) => string;
  onTurnOff: () => void;
}) {
  const t = useT(modulesMessages);
  const locale = useLocale();
  const enable = useEnableModule();
  const { module, state } = props;
  const name = module.name[locale];
  const blockedBy = (MODULE_REQUIRES[state.id] ?? []).map(props.nameOf);
  const turnOn = () =>
    enable.mutate(
      { id: state.id, enabled: true },
      {
        onSuccess: () => toast.success(t("turnedOn", { name })),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  const switchId = `module-${state.id}`;
  return (
    <Item className="px-0">
      <ItemContent>
        <ItemTitle>
          <label htmlFor={switchId}>{name}</label>
        </ItemTitle>
        <ItemDescription className="line-clamp-none">{module.description[locale]}</ItemDescription>
        {state.enabled && !state.active ? (
          <p className="text-muted-foreground text-sm">{t("needs", { modules: blockedBy.join(", ") })}</p>
        ) : null}
      </ItemContent>
      <ItemActions>
        <span className="text-muted-foreground text-sm" aria-hidden>
          {state.active ? t("on") : t("off")}
        </span>
        <Switch
          id={switchId}
          checked={state.enabled}
          disabled={enable.isPending}
          onCheckedChange={(checked) => (checked ? turnOn() : props.onTurnOff())}
        />
      </ItemActions>
    </Item>
  );
}

/** Administration → Modules: turns the modules on and off for everyone. */
export function ModulesPage() {
  const t = useT(modulesMessages);
  const locale = useLocale();
  const query = useModuleStates();
  const enable = useEnableModule();
  const [turningOff, setTurningOff] = useState<SwitchableModule | null>(null);
  const modules = useAllModules().filter((module): module is SwitchableModule => !module.core);
  const nameOf = (id: ModuleId) => modules.find((module) => module.id === id)?.name[locale] ?? id;

  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("title")} description={t("description")} />
      {query.isPending ? (
        <LoadingState />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <Card>
          <CardContent className="divide-y">
            {query.data.modules.flatMap((state) => {
              const module = modules.find((candidate) => candidate.id === state.id);
              return module
                ? [
                    <ModuleRow
                      key={state.id}
                      module={module}
                      state={state}
                      nameOf={nameOf}
                      onTurnOff={() => setTurningOff(module)}
                    />,
                  ]
                : [];
            })}
          </CardContent>
        </Card>
      )}
      <ConfirmDialog
        open={turningOff !== null}
        onOpenChange={(open) => {
          if (!open) setTurningOff(null);
        }}
        title={turningOff ? t("turnOff", { name: turningOff.name[locale] }) : ""}
        description={t("turnOffText")}
        confirmLabel={t("turnOffConfirm")}
        destructive
        onConfirm={async () => {
          if (!turningOff) return;
          const name = turningOff.name[locale];
          try {
            await enable.mutateAsync({ id: turningOff.id, enabled: false });
            toast.success(t("turnedOff", { name }));
          } catch (error) {
            toast.error(errorMessage(error));
            throw error;
          }
        }}
      />
    </Page>
  );
}
