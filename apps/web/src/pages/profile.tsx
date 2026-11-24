import { useEffect, useId, useRef, useState } from "react";
import { Loader2Icon, LockIcon } from "lucide-react";
import { Helmet } from "react-helmet-async";
import { toast } from "sonner";
import { usernameProblem } from "@dailify/shared";

import { copy } from "@/components/dashboard/copy";
import { DeleteAccount } from "@/components/delete-account";
import { ActionSheet } from "@/components/kit/action-sheet";
import { ListGroup, ListRow } from "@/components/kit/list";
import { PageHeader } from "@/components/kit/page-header";
import { accountGroups, accountPage } from "@/components/settings-list";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { removeProfilePhoto, uploadProfilePhoto } from "@/functions/api";
import { fill } from "@/functions/functions";
import { useEffectEvent } from "@/hooks/useEffectEvent";
import { useUser } from "@/hooks/useUser";
import { authClient, settle, useSession } from "@/lib/auth";
import { formString } from "@/lib/form";
import { signOutAndReload } from "@/lib/native-auth";
import { cn } from "@/lib/utils";

const PHOTO_PX = 512;

/** Center-cropped square JPEG, at most `PHOTO_PX` a side: the server takes 2 MB at most. */
async function squarePhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.width, img.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(PHOTO_PX, side);
    const left = (img.width - side) / 2;
    const top = (img.height - side) / 2;
    canvas
      .getContext("2d")
      ?.drawImage(img, left, top, side, side, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", 0.85),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Foto (a enviada, a do Google, ou a inicial), nome e e-mail. Com `onPhoto`, a foto é um botão. */
export function ProfileHero({
  name,
  email,
  imageUrl,
  onPhoto,
  busy,
}: {
  name: string;
  email?: string;
  imageUrl?: string;
  onPhoto?: () => void;
  busy?: boolean;
}): JSX.Element {
  const avatar = (
    <Avatar className="size-18 flex-none rounded-full">
      <AvatarImage src={imageUrl} alt="" />
      <AvatarFallback className="rounded-full bg-fill text-3xl font-semibold text-ink">
        {(name || email || "").charAt(0).toUpperCase()}
      </AvatarFallback>
      {busy && (
        <span className="absolute inset-0 grid place-items-center bg-scrim">
          <Loader2Icon className="size-6 animate-spin text-on-brand" aria-hidden="true" />
        </span>
      )}
    </Avatar>
  );
  return (
    <div className="flex items-center gap-4 px-1 pt-5">
      {onPhoto ? (
        <button
          type="button"
          onClick={onPhoto}
          disabled={busy}
          aria-busy={busy || undefined}
          aria-label={busy ? copy.profile.photoUploading : copy.profile.photoChange}
          className="flex-none cursor-pointer rounded-full focus-ring disabled:cursor-default"
        >
          {avatar}
        </button>
      ) : (
        avatar
      )}
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-title-3 font-semibold">{name}</span>
        <span className="truncate text-subhead text-ink-secondary">{email}</span>
      </div>
    </div>
  );
}

type SaveUsername = (username: string) => Promise<"ok" | "taken" | "error">;

/** The form inside the dialog: it mounts on each open, so it starts from the stored name. */
function UsernameForm({
  current,
  check,
  save,
  onDone,
}: {
  current: string;
  check: (username: string) => Promise<boolean | null>;
  save: SaveUsername;
  onDone: () => void;
}): JSX.Element {
  const statusId = useId();
  const [name, setName] = useState(current);
  // `available` is for `name` only: a reply for an older value never shows.
  const [checked, setChecked] = useState<{ name: string; available: boolean | null }>();
  const [saving, setSaving] = useState(false);
  const problem = name ? usernameProblem(name) : null;
  const unchanged = name === current;
  const available = checked?.name === name ? checked.available : undefined;

  const ask = useEffectEvent((value: string) =>
    check(value).then((ok) => setChecked({ name: value, available: ok })),
  );
  useEffect(() => {
    if (!name || problem || unchanged) return;
    const timer = setTimeout(() => void ask(name), 400);
    return () => clearTimeout(timer);
  }, [name, problem, unchanged]);

  const status =
    !name || unchanged
      ? copy.profile.usernameHint
      : problem
        ? copy.profile.usernameProblem[problem]
        : available === false
          ? copy.profile.usernameTaken
          : available
            ? copy.profile.usernameAvailable
            : available === null
              ? copy.profile.usernameHint
              : copy.profile.usernameChecking;
  const invalid = !!problem || available === false;

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (unchanged) return onDone();
    setSaving(true);
    const result = await save(name);
    setSaving(false);
    if (result === "ok") return onDone();
    if (result === "taken") return setChecked({ name, available: false });
    toast.error(copy.profile.usernameError);
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-6">
      <div className="grid gap-2">
        <Label htmlFor="username">{copy.profile.username}</Label>
        <Input
          id="username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={name}
          onChange={(e) => setName(e.target.value.toLowerCase())}
          aria-invalid={invalid || undefined}
          aria-describedby={statusId}
        />
        <p
          id={statusId}
          aria-live="polite"
          className={cn("text-footnote text-ink-secondary", invalid && "text-brand-text")}
        >
          {status}
        </p>
      </div>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="secondary">
            {copy.form.cancel}
          </Button>
        </DialogClose>
        <Button type="submit" loading={saving} disabled={!name || invalid}>
          {saving ? copy.profile.saving : copy.form.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Só props: `check` answers null when it couldn't ask, and the server decides on save. */
export function UsernameDialog({
  open,
  onOpenChange,
  current,
  check,
  save,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: string;
  check: (username: string) => Promise<boolean | null>;
  save: SaveUsername;
}): JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.profile.usernameTitle}</DialogTitle>
          <DialogDescription>{copy.profile.usernameDescription}</DialogDescription>
        </DialogHeader>
        <UsernameForm
          current={current}
          check={check}
          save={save}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

const checkUsername = async (username: string) => {
  const { data } = await settle(authClient.isUsernameAvailable({ username }));
  return data ? data.available : null;
};

const saveUsername: SaveUsername = async (username) => {
  const { error } = await settle(authClient.updateUser({ username }));
  if (!error) return "ok";
  return error.code === "USERNAME_IS_ALREADY_TAKEN" ? "taken" : "error";
};

export default function ProfilePage(): JSX.Element {
  const user = useUser();
  const { refetch } = useSession();
  const [editOpen, setEditOpen] = useState(false);
  const [usernameOpen, setUsernameOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = formString(new FormData(e.currentTarget), "name").trim();
    if (name === user?.name) return setEditOpen(false);

    setSaving(true);
    const { error } = await settle(authClient.updateUser({ name }));
    setSaving(false);
    if (error) return void toast.error(copy.profile.nameError);
    setEditOpen(false);
  };

  // The 5-minute cookie cache would still hand back the old `image`.
  const reloadUser = () => refetch({ query: { disableCookieCache: true } });

  const pickPhoto = async (file: File) => {
    setPhotoBusy(true);
    const form = new FormData();
    let error: { message: string } | undefined;
    try {
      form.append("photo", await squarePhoto(file), "photo.jpg");
      ({ error } = await uploadProfilePhoto(form));
    } catch {
      error = { message: "" };
    }
    if (!error) await reloadUser();
    setPhotoBusy(false);
    if (error) toast.error(copy.profile.photoError, { description: error.message || undefined });
  };

  const removePhoto = async () => {
    setPhotoBusy(true);
    const { error } = await removeProfilePhoto();
    if (!error) await reloadUser();
    setPhotoBusy(false);
    if (error) toast.error(copy.profile.photoRemoveError, { description: error.message });
  };

  const leave = () => signOutAndReload();

  const name = user?.name ?? "";
  // The offline last-user cache carries no username.
  const username =
    user && "username" in user && typeof user.username === "string" ? user.username : "";
  const edit = () => setEditOpen(true);

  return (
    <main className={accountPage}>
      <Helmet>
        <title>{copy.pageTitle.profile}</title>
      </Helmet>
      <PageHeader title={copy.profile.pageTitle} className="px-1" />

      <ProfileHero
        name={name}
        email={user?.email}
        imageUrl={user?.image ?? undefined}
        onPhoto={() => setPhotoOpen(true)}
        busy={photoBusy}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void pickPhoto(file);
        }}
      />

      <div className={accountGroups}>
        <ListGroup title={copy.profile.groupData} footer={copy.profile.emailLocked}>
          <ListRow
            label={copy.profile.name}
            value={name || <span className="text-ink-tertiary">{copy.profile.empty}</span>}
            accessory="chevron"
            onClick={edit}
          />
          <ListRow
            label={copy.profile.username}
            value={
              username ? (
                fill(copy.profile.usernameValue, { username })
              ) : (
                <span className="text-ink-tertiary">{copy.profile.usernameSet}</span>
              )
            }
            accessory="chevron"
            onClick={() => setUsernameOpen(true)}
          />
          <ListRow
            label={copy.profile.email}
            value={user?.email}
            trailing={<LockIcon className="size-4 text-ink-secondary" aria-hidden="true" />}
          />
        </ListGroup>

        <ListGroup title={copy.profile.groupAccount} footer={copy.profile.dangerDescription}>
          <ListRow label={copy.profile.signOut} onClick={leave} />
          <DeleteAccount />
        </ListGroup>
      </div>

      <ActionSheet
        open={photoOpen}
        onOpenChange={setPhotoOpen}
        title={copy.profile.photoTitle}
        actions={[
          { label: copy.profile.photoChoose, onSelect: () => fileRef.current?.click() },
          ...(user?.image
            ? [
                {
                  label: copy.profile.photoRemove,
                  onSelect: () => void removePhoto(),
                  destructive: true,
                },
              ]
            : []),
        ]}
      />

      <UsernameDialog
        open={usernameOpen}
        onOpenChange={setUsernameOpen}
        current={username}
        check={checkUsername}
        save={saveUsername}
      />

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.profile.editTitle}</DialogTitle>
            <DialogDescription>{copy.profile.editDescription}</DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-6">
            <div className="grid gap-2">
              <Label htmlFor="name">{copy.profile.name}</Label>
              <Input
                id="name"
                name="name"
                required
                autoComplete="name"
                defaultValue={name}
                placeholder={copy.profile.name}
              />
            </div>

            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="secondary">
                  {copy.form.cancel}
                </Button>
              </DialogClose>

              <Button type="submit" loading={saving}>
                {saving ? copy.profile.saving : copy.form.save}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </main>
  );
}
