import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Archive,
  ArchiveRestore,
  Bot,
  FolderGit2,
  Library,
  Plus,
  Settings,
  Users,
  UserRoundCog,
} from "lucide-react";
import type { AdminSpace, SpaceCreateInput, SpaceTeam } from "@hub/shared/api/handbook/spaces";
import type { SpaceAccess, SpaceSource } from "@hub/shared/handbook/roles";
import { MAX_SPACE_SLUG_LENGTH, pageUrl, slugify } from "@hub/shared/handbook/paths";
import {
  SPACE_TEMPLATE_KEYS,
  SPACE_TEMPLATES,
  type SpaceTemplateKey,
} from "@hub/shared/handbook/space-templates";
import { ConfirmDialog } from "@meldgrove/ui/confirm-dialog";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { EmptyState, ErrorState, LoadingState } from "@meldgrove/ui/states";
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import { Card } from "@meldgrove/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@meldgrove/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@meldgrove/ui/field";
import { Input } from "@meldgrove/ui/input";
import { OptionPicker } from "@/components/option-picker";
import { RadioGroup, RadioGroupItem } from "@meldgrove/ui/radio-group";
import { Spinner } from "@meldgrove/ui/spinner";
import { Textarea } from "@meldgrove/ui/textarea";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { ApiError, errorMessage } from "../api";
import { PeoplePicker } from "../spaces/people-picker";
import { useSetGitSettings } from "../git/api";
import { GitSettingsFields } from "../git/git-fields";
import { RepositoryLink, SyncNowButton, SyncStatus } from "../git/git-notice";
import { messages as gitMessages } from "../git/messages";
import { emptyGitForm, gitFormOf, gitSettingsOf, type GitForm } from "../git/rules";
import {
  useAdminSpaces,
  useArchiveSpace,
  useCreateSpace,
  useSetAccess,
  useSetCollection,
  useSetOwners,
} from "./api";
import { messages } from "./messages";

/** A URL slug from a space name, within the space slug's length. */
export function spaceSlugFrom(name: string): string {
  return slugify(name, "").slice(0, MAX_SPACE_SLUG_LENGTH).replace(/-+$/, "");
}

/** The fields' messages of a refused request (`fields`), and the rest as one error. */
function problemsOf(error: unknown) {
  const fields = error instanceof ApiError ? (error.fields ?? {}) : {};
  const general = error && !(error instanceof ApiError && error.fields) ? error : null;
  return { fields, general };
}

/** Who reads a space: everyone with access to the Hub, or the people of chosen teams. */
function AccessFields(props: {
  access: SpaceAccess;
  teamIds: string[];
  teams: SpaceTeam[];
  onChange: (value: { access: SpaceAccess; teamIds: string[] }) => void;
  error?: string;
}) {
  const t = useT(messages);
  // Teams that are no longer active stay chosen until someone removes them.
  const labels = Object.fromEntries(props.teams.map((team) => [team.id, team.name]));
  return (
    <FieldSet>
      <FieldLegend variant="label">{t("access")}</FieldLegend>
      <RadioGroup
        value={props.access}
        onValueChange={(value) => props.onChange({ access: value as SpaceAccess, teamIds: props.teamIds })}
        className="gap-2"
      >
        {(["everyone", "teams"] as const).map((value) => (
          <FieldLabel key={value} htmlFor={`access-${value}`} className="[&>*]:data-[slot=field]:p-3">
            <Field orientation="horizontal">
              <RadioGroupItem value={value} id={`access-${value}`} />
              <FieldContent>
                <FieldTitle>{value === "everyone" ? t("accessEveryone") : t("accessTeams")}</FieldTitle>
                <FieldDescription className="text-xs">
                  {value === "everyone" ? t("accessEveryoneHint") : t("accessTeamsHint")}
                </FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
      {props.access === "teams" ? (
        <Field data-invalid={Boolean(props.error)}>
          <FieldLabel htmlFor="space-teams">{t("teams")}</FieldLabel>
          <OptionPicker
            id="space-teams"
            multiple
            options={props.teams.map((team) => ({ value: team.id, label: team.name }))}
            labels={labels}
            value={props.teamIds}
            onChange={(teamIds) => props.onChange({ access: props.access, teamIds })}
            placeholder={t("chooseTeams")}
            searchPlaceholder={t("findTeam")}
            emptyText={t("noTeams")}
            clearLabel={t("removeTeam")}
            invalid={Boolean(props.error)}
          />
          {props.teams.length === 0 ? <FieldDescription>{t("noTeamsHint")}</FieldDescription> : null}
          {props.error ? <FieldError>{props.error}</FieldError> : null}
        </Field>
      ) : null}
    </FieldSet>
  );
}

/** Where a new space's pages come from: written in the Hub, or a GitHub repository. */
function SourcePicker(props: { value: SpaceSource; onChange: (value: SpaceSource) => void }) {
  const tg = useT(gitMessages);
  return (
    <FieldSet>
      <FieldLegend variant="label">{tg("source")}</FieldLegend>
      <RadioGroup
        value={props.value}
        onValueChange={(value) => props.onChange(value as SpaceSource)}
        className="grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {(["pages", "git"] as const).map((value) => (
          <FieldLabel key={value} htmlFor={`source-${value}`} className="[&>*]:data-[slot=field]:p-3">
            <Field orientation="horizontal">
              <RadioGroupItem value={value} id={`source-${value}`} />
              <FieldContent>
                <FieldTitle>{value === "pages" ? tg("sourcePages") : tg("sourceGit")}</FieldTitle>
                <FieldDescription className="text-xs">
                  {value === "pages" ? tg("sourcePagesHint") : tg("sourceGitHint")}
                </FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}

function CreateSpaceDialog(props: { teams: SpaceTeam[]; onClose: () => void }) {
  const me = useMe();
  const t = useT(messages);
  const tc = useT(common);
  const create = useCreateSpace();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [template, setTemplate] = useState<SpaceTemplateKey>("blank");
  const [source, setSource] = useState<SpaceSource>("pages");
  const [git, setGit] = useState<GitForm>(emptyGitForm);
  const [access, setAccess] = useState<{ access: SpaceAccess; teamIds: string[] }>({
    access: "everyone",
    teamIds: [],
  });
  const [ownerIds, setOwnerIds] = useState<string[]>([]);
  const { fields, general } = problemsOf(create.error);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const space = {
      name: name.trim(),
      slug: slug.trim(),
      description: description.trim(),
      access: access.access,
      teamIds: access.access === "teams" ? access.teamIds : [],
      ownerIds,
    };
    // A space from GitHub has no template: its pages come from the repository.
    const input: SpaceCreateInput =
      source === "git" ? { ...space, git: gitSettingsOf(git) } : { ...space, template };
    create.mutate(input, {
      onSuccess: () => {
        toast.success(t("created"));
        props.onClose();
      },
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !create.isPending && props.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("createSpaceTitle")}</DialogTitle>
            <DialogDescription>{t("createSpaceDescription")}</DialogDescription>
          </DialogHeader>
          <Field data-invalid={Boolean(fields.name)}>
            <FieldLabel htmlFor="space-name">{t("spaceName")}</FieldLabel>
            <Input
              id="space-name"
              value={name}
              maxLength={80}
              required
              aria-invalid={Boolean(fields.name)}
              onChange={(event) => {
                setName(event.target.value);
                if (!slugEdited) setSlug(spaceSlugFrom(event.target.value));
              }}
            />
            {fields.name ? <FieldError>{fields.name}</FieldError> : null}
          </Field>
          <Field data-invalid={Boolean(fields.slug)}>
            <FieldLabel htmlFor="space-slug">{t("spaceSlug")}</FieldLabel>
            <Input
              id="space-slug"
              value={slug}
              maxLength={MAX_SPACE_SLUG_LENGTH}
              required
              className="font-mono"
              aria-invalid={Boolean(fields.slug)}
              onChange={(event) => {
                setSlug(event.target.value.toLowerCase());
                setSlugEdited(true);
              }}
            />
            <FieldDescription>{t("spaceSlugHint", { url: pageUrl(slug || "…", "") })}</FieldDescription>
            {fields.slug ? <FieldError>{fields.slug}</FieldError> : null}
          </Field>
          <Field data-invalid={Boolean(fields.description)}>
            <FieldLabel htmlFor="space-description">{t("spaceDescription")}</FieldLabel>
            <Textarea
              id="space-description"
              value={description}
              maxLength={500}
              rows={3}
              onChange={(event) => setDescription(event.target.value)}
            />
            <FieldDescription>{t("spaceDescriptionHint")}</FieldDescription>
            {fields.description ? <FieldError>{fields.description}</FieldError> : null}
          </Field>
          {me.role === "superadmin" ? <SourcePicker value={source} onChange={setSource} /> : null}
          {source === "git" ? (
            <GitSettingsFields value={git} onChange={setGit} errors={fields} prefix="git." />
          ) : null}
          <AccessFields
            access={access.access}
            teamIds={access.teamIds}
            teams={props.teams}
            onChange={setAccess}
            error={fields.teamIds}
          />
          <Field data-invalid={Boolean(fields.ownerIds)}>
            <FieldLabel htmlFor="space-owners">{t("owners")}</FieldLabel>
            <PeoplePicker id="space-owners" multiple value={ownerIds} onChange={setOwnerIds} />
            <FieldDescription>{t("ownersHint")}</FieldDescription>
            {fields.ownerIds ? <FieldError>{fields.ownerIds}</FieldError> : null}
          </Field>
          {source === "pages" ? (
            <TemplatePicker value={template} onChange={setTemplate} error={fields.template} />
          ) : null}
          {general ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(general)}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={create.isPending} onClick={props.onClose}>
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                create.isPending ||
                !name.trim() ||
                !slug.trim() ||
                (source === "git" && !git.repository.trim())
              }
            >
              {create.isPending ? <Spinner /> : null}
              {t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The template a new space starts with, and what it brings. */
function TemplatePicker(props: {
  value: SpaceTemplateKey;
  onChange: (value: SpaceTemplateKey) => void;
  error: string | undefined;
}) {
  const t = useT(messages);
  const chosen = SPACE_TEMPLATES[props.value];
  return (
    <FieldSet>
      <FieldLegend variant="label">{t("template")}</FieldLegend>
      <FieldDescription>{t("templateHint")}</FieldDescription>
      <RadioGroup
        value={props.value}
        onValueChange={(value) => props.onChange(value as SpaceTemplateKey)}
        className="grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {SPACE_TEMPLATE_KEYS.map((key) => (
          <FieldLabel key={key} htmlFor={`template-${key}`} className="[&>*]:data-[slot=field]:p-3">
            <Field orientation="horizontal">
              <RadioGroupItem value={key} id={`template-${key}`} />
              <FieldContent>
                <FieldTitle>{SPACE_TEMPLATES[key].label}</FieldTitle>
                <FieldDescription className="text-xs">{SPACE_TEMPLATES[key].description}</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
      <FieldDescription>
        {t("templateTypes", { types: chosen.pageTypes.map((pageType) => pageType.label).join(", ") })}{" "}
        {chosen.pages.length > 0
          ? t("templatePages", { pages: chosen.pages.map((page) => page.title).join(", ") })
          : t("templateNoPages")}
      </FieldDescription>
      {props.error ? <FieldError>{props.error}</FieldError> : null}
    </FieldSet>
  );
}

/** Changes who reads a space. */
function AccessDialog(props: { space: AdminSpace; teams: SpaceTeam[]; onClose: () => void }) {
  const t = useT(messages);
  const tc = useT(common);
  const save = useSetAccess();
  // The space's own teams first, also inactive ones, so they keep their names.
  const teams = [
    ...props.space.teams,
    ...props.teams.filter((team) => !props.space.teams.some((own) => own.id === team.id)),
  ];
  const [access, setAccess] = useState({
    access: props.space.access,
    teamIds: props.space.teams.map((team) => team.id),
  });
  const { fields, general } = problemsOf(save.error);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(
      {
        slug: props.space.slug,
        access: { access: access.access, teamIds: access.access === "teams" ? access.teamIds : [] },
      },
      {
        onSuccess: () => {
          toast.success(t("accessSaved"));
          props.onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && props.onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("accessTitle", { name: props.space.name })}</DialogTitle>
            <DialogDescription>{t("accessDescription")}</DialogDescription>
          </DialogHeader>
          <AccessFields
            access={access.access}
            teamIds={access.teamIds}
            teams={teams}
            onChange={setAccess}
            error={fields.teamIds}
          />
          {general ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(general)}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={props.onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Spinner /> : null}
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Changes where a space from GitHub comes from: its repository, folder and filters. */
function RepositoryDialog(props: { space: AdminSpace; onClose: () => void }) {
  const tg = useT(gitMessages);
  const tc = useT(common);
  const save = useSetGitSettings();
  const [git, setGit] = useState<GitForm>(() =>
    props.space.git ? gitFormOf(props.space.git) : emptyGitForm(),
  );
  const { fields, general } = problemsOf(save.error);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(
      { slug: props.space.slug, settings: gitSettingsOf(git) },
      {
        onSuccess: () => {
          toast.success(tg("repositorySaved"));
          props.onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && props.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{tg("repositoryTitle", { name: props.space.name })}</DialogTitle>
            <DialogDescription>{tg("repositoryDescription")}</DialogDescription>
          </DialogHeader>
          <GitSettingsFields value={git} onChange={setGit} errors={fields} />
          {general ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(general)}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={props.onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending || !git.repository.trim()}>
              {save.isPending ? <Spinner /> : null}
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Chooses a space's owners. */
function OwnersDialog(props: { space: AdminSpace; onClose: () => void }) {
  const t = useT(messages);
  const tc = useT(common);
  const save = useSetOwners();
  const before = props.space.owners.map((owner) => owner.id);
  const [owners, setOwners] = useState(before);
  const labels = Object.fromEntries(props.space.owners.map((owner) => [owner.id, owner.name]));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(
      { slug: props.space.slug, before, after: owners },
      {
        onSuccess: () => {
          toast.success(t("ownersSaved"));
          props.onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && props.onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("ownersTitle", { name: props.space.name })}</DialogTitle>
            <DialogDescription>{t("ownersDescription")}</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="space-owners">{t("owners")}</FieldLabel>
            <PeoplePicker id="space-owners" multiple value={owners} onChange={setOwners} labels={labels} />
          </Field>
          {save.error ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(save.error)}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={props.onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Spinner /> : null}
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Sets or removes a space's name for bots, the collection bots ask for its pages with. */
function BotNameDialog(props: { space: AdminSpace; onClose: () => void }) {
  const t = useT(messages);
  const tc = useT(common);
  const save = useSetCollection();
  const [collection, setCollection] = useState(props.space.collection ?? "");
  const { fields, general } = problemsOf(save.error);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(
      { slug: props.space.slug, collection: collection.trim() || null },
      {
        onSuccess: () => {
          toast.success(t("botNameSaved"));
          props.onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && props.onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("botNameTitle", { name: props.space.name })}</DialogTitle>
            <DialogDescription>{t("botNameDescription")}</DialogDescription>
          </DialogHeader>
          <Field data-invalid={Boolean(fields.collection)}>
            <FieldLabel htmlFor="space-collection">{t("botName")}</FieldLabel>
            <Input
              id="space-collection"
              value={collection}
              maxLength={40}
              className="font-mono"
              aria-invalid={Boolean(fields.collection)}
              onChange={(event) => setCollection(event.target.value.toLowerCase())}
            />
            <FieldDescription>{t("botNameHint")}</FieldDescription>
            {fields.collection ? <FieldError>{fields.collection}</FieldError> : null}
          </Field>
          {general ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(general)}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={props.onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Spinner /> : null}
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Dialogs =
  | { kind: "create" }
  | { kind: "access"; space: AdminSpace }
  | { kind: "owners"; space: AdminSpace }
  | { kind: "botName"; space: AdminSpace }
  | { kind: "repository"; space: AdminSpace }
  | { kind: "archive"; space: AdminSpace }
  | null;

function SpaceRow(props: { space: AdminSpace; reads: boolean; onDialog: (dialog: Dialogs) => void }) {
  const t = useT(messages);
  const tg = useT(gitMessages);
  const archive = useArchiveSpace();
  const me = useMe();
  const { space } = props;
  const archived = space.archived;
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {props.reads ? (
            <Link
              to="/handbook/$space"
              params={{ space: space.slug }}
              className="font-medium hover:underline"
            >
              {space.name}
            </Link>
          ) : (
            <span className="font-medium">{space.name}</span>
          )}
          <span className="text-muted-foreground font-mono text-xs">{pageUrl(space.slug, "")}</span>
          {archived ? <Badge variant="secondary">{t("archived")}</Badge> : null}
        </div>
        {space.description ? (
          <p className="text-muted-foreground text-sm break-words">{space.description}</p>
        ) : null}
        <p className="text-muted-foreground text-xs">
          {space.access === "everyone"
            ? t("readByEveryone")
            : t("readByTeams", { teams: space.teams.map((team) => team.name).join(", ") || "–" })}
          {" · "}
          {space.owners.length > 0
            ? t("ownedBy", { names: space.owners.map((owner) => owner.name).join(", ") })
            : t("noOwners")}
          {space.collection ? (
            <>
              {" · "}
              <span className="font-mono">{t("forBots", { collection: space.collection })}</span>
            </>
          ) : null}
        </p>
        {space.git ? (
          <div className="flex items-start gap-2 text-xs">
            <FolderGit2 aria-hidden className="text-muted-foreground mt-px size-3.5 shrink-0" />
            <div className="min-w-0 space-y-0.5">
              <p className="break-words">
                <RepositoryLink source={space.git} />
                {space.git.directory ? (
                  <span className="text-muted-foreground">
                    {" · "}
                    {tg("folder", { directory: space.git.directory })}
                  </span>
                ) : null}
              </p>
              <SyncStatus source={space.git} />
            </div>
          </div>
        ) : null}
      </div>
      {/* At most 60% of the row: with many buttons (spaces from GitHub, German) they wrap. */}
      <div className="flex flex-wrap gap-2 sm:max-w-[60%] sm:justify-end">
        <Button variant="outline" size="sm" onClick={() => props.onDialog({ kind: "access", space })}>
          <Users />
          {t("accessButton")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => props.onDialog({ kind: "owners", space })}>
          <UserRoundCog />
          {t("ownersButton")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => props.onDialog({ kind: "botName", space })}>
          <Bot />
          {t("botNameButton")}
        </Button>
        {space.git ? (
          <>
            {me.role === "superadmin" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => props.onDialog({ kind: "repository", space })}
              >
                <FolderGit2 />
                {tg("repositoryButton")}
              </Button>
            ) : null}
            {!archived ? <SyncNowButton slug={space.slug} /> : null}
          </>
        ) : null}
        {props.reads ? (
          <Button variant="outline" size="sm" asChild>
            <Link to="/handbook/$space/-/settings" params={{ space: space.slug }}>
              <Settings />
              {t("settings")}
            </Link>
          </Button>
        ) : null}
        {archived ? (
          <Button
            variant="outline"
            size="sm"
            disabled={archive.isPending}
            onClick={() =>
              archive.mutate(
                { slug: space.slug, archive: false },
                {
                  onSuccess: () => toast.success(t("unarchivedDone")),
                  onError: (error) => toast.error(errorMessage(error)),
                },
              )
            }
          >
            {archive.isPending ? <Spinner /> : <ArchiveRestore />}
            {t("unarchive")}
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => props.onDialog({ kind: "archive", space })}>
            <Archive />
            {t("archive")}
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * Administration → Handbook spaces: every space, also those the admin does
 * not read. Admins create spaces, choose who reads them and who owns them,
 * and archive them; the pages they read and edit only as readers, owners or
 * editors (the server checks it).
 */
export function AdminSpacesPage() {
  const t = useT(messages);
  const me = useMe();
  const spaces = useAdminSpaces();
  const archive = useArchiveSpace();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const myTeams = new Set(me.teams.map((team) => team.id));
  // Owners and editors read their spaces too; editors are not listed here, so their links may be missing.
  const reads = (space: AdminSpace) =>
    space.access === "everyone" ||
    space.teams.some((team) => myTeams.has(team.id)) ||
    space.owners.some((owner) => owner.id === me.id);
  const teams = spaces.data?.teams ?? [];
  const create = (
    <Button onClick={() => setDialog({ kind: "create" })}>
      <Plus />
      {t("newSpace")}
    </Button>
  );
  return (
    <Page>
      <PageHeader title={t("spacesTitle")} description={t("spacesDescription")} actions={create} />
      {spaces.isPending ? (
        <LoadingState />
      ) : spaces.isError ? (
        <ErrorState error={spaces.error} onRetry={() => void spaces.refetch()} />
      ) : spaces.data.items.length === 0 ? (
        <EmptyState
          icon={<Library />}
          title={t("noSpaces")}
          description={t("noSpacesHint")}
          action={create}
        />
      ) : (
        <Card className="py-0">
          <ul className="divide-y">
            {spaces.data.items.map((space) => (
              <SpaceRow key={space.id} space={space} reads={reads(space)} onDialog={setDialog} />
            ))}
          </ul>
        </Card>
      )}
      {dialog?.kind === "create" ? <CreateSpaceDialog teams={teams} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "access" ? (
        <AccessDialog space={dialog.space} teams={teams} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "owners" ? (
        <OwnersDialog space={dialog.space} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "botName" ? (
        <BotNameDialog space={dialog.space} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "repository" ? (
        <RepositoryDialog space={dialog.space} onClose={() => setDialog(null)} />
      ) : null}
      <ConfirmDialog
        open={dialog?.kind === "archive"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t("archiveTitle", { name: dialog?.kind === "archive" ? dialog.space.name : "" })}
        description={t("archiveDescription")}
        confirmLabel={t("archive")}
        destructive
        onConfirm={() =>
          dialog?.kind === "archive" &&
          archive.mutateAsync({ slug: dialog.space.slug, archive: true }).then(
            () => toast.success(t("archivedDone")),
            (error: unknown) => {
              toast.error(errorMessage(error));
              throw error;
            },
          )
        }
      />
    </Page>
  );
}
