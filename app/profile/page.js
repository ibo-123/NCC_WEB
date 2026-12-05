"use client";

import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { PlatformShell } from "@/components/layout/PlatformShell.js";
import { PageHeader } from "@/components/layout/AppShell.js";
import { Card } from "@/components/ui/Card.js";
import { Badge } from "@/components/ui/Badge.js";
import { Field } from "@/components/ui/Field.js";
import { Button } from "@/components/ui/Button.js";
import { Callout } from "@/components/ui/Callout.js";
import { usePlatform } from "@/components/providers/PlatformProvider.js";
import { formatShortDate, statusToTone } from "@/lib/status.js";

export default function ProfilePage() {
  const { currentUser, currentTeam, updateHandles, hydrated } = usePlatform();

  const [codeforces, setCodeforces] = useState("");
  const [leetcode, setLeetcode] = useState("");
  const [dirty, setDirty] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [savedBanner, setSavedBanner] = useState(false);
  const [saving, setSaving] = useState(false);

  // Only sync server values into the form when the user is not mid-edit.
  useEffect(() => {
    if (!hydrated || !currentUser || dirty) return;
    setCodeforces(currentUser.handles?.codeforces ?? "");
    setLeetcode(currentUser.handles?.leetcode ?? "");
  }, [hydrated, currentUser, dirty]);

  async function handleSave(e) {
    e.preventDefault();
    if (!hydrated || !currentUser) return;
    setSavedBanner(false);
    setSaving(true);
    try {
      const res = await updateHandles({ codeforces, leetcode });
      if (!res.ok) {
        setFieldErrors(res.fieldErrors ?? {});
        return;
      }
      if (res.handles) {
        setCodeforces(res.handles.codeforces ?? "");
        setLeetcode(res.handles.leetcode ?? "");
      }
      setDirty(false);
      setFieldErrors({});
      setSavedBanner(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <PlatformShell
      mode="student"
      breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Profile" }]}
    >
      <PageHeader
        title="Profile & Linked Handles"
        description="Manage your Codeforces and LeetCode usernames used across provisional checks and contest standings."
      />

      {!hydrated ? (
        <Callout tone="warn" className="mb-4">
          Loading your profile…
        </Callout>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
            <div>
              <h2 className="m-0 text-lg font-semibold">{currentUser?.name ?? "Student"}</h2>
              <p className="m-0 mt-0.5 text-sm text-muted">{currentUser?.email ?? ""}</p>
            </div>
            <Badge tone={statusToTone(currentUser?.status)} dot>
              {currentUser?.status ?? "active"}
            </Badge>
          </div>

          <dl className="m-0 grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs font-semibold tracking-wider text-muted uppercase">Role</dt>
              <dd className="m-0 mt-1 capitalize text-fg">{currentUser?.role ?? "student"}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wider text-muted uppercase">Official Rating</dt>
              <dd className="m-0 mt-1 font-mono font-semibold text-fg tabular-nums">
                {currentUser?.rating !== null && currentUser?.rating !== undefined
                  ? currentUser.rating.toFixed(2)
                  : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wider text-muted uppercase">Active Team</dt>
              <dd className="m-0 mt-1 text-fg">{currentTeam ? currentTeam.name : "None"}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wider text-muted uppercase">Joined</dt>
              <dd className="m-0 mt-1 text-fg-2 tabular-nums">{formatShortDate(currentUser?.createdAt)}</dd>
            </div>
          </dl>
        </Card>

        <Card>
          <h2 className="m-0 text-base font-semibold">Linked Judge Handles</h2>
          <p className="mt-1 mb-4 text-sm text-fg-2">
            Handles are trimmed automatically and must be unique across all platform accounts.
          </p>

          {savedBanner ? (
            <Callout tone="ok" className="mb-4">
              Your linked handles have been updated. Open My streak and sync to refresh activity.
            </Callout>
          ) : null}

          <form onSubmit={handleSave} className="flex flex-col gap-4">
            <Field
              label="Codeforces handle"
              value={codeforces}
              onChange={(e) => {
                setDirty(true);
                setCodeforces(e.target.value);
              }}
              error={fieldErrors.codeforces}
              hint="Required for provisional solve checks and Codeforces contest standings."
              placeholder="e.g. seid11"
              disabled={!hydrated || !currentUser || saving}
            />

            <Field
              label="LeetCode handle"
              value={leetcode}
              onChange={(e) => {
                setDirty(true);
                setLeetcode(e.target.value);
              }}
              error={fieldErrors.leetcode}
              hint="Optional profile reference. LeetCode automated checks are unavailable in v1."
              placeholder="e.g. ibro_man"
              disabled={!hydrated || !currentUser || saving}
            />

            <div>
              <Button type="submit" disabled={!hydrated || !currentUser || saving}>
                <Save aria-hidden="true" size={15} />
                {saving ? "Saving…" : "Save handles"}
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </PlatformShell>
  );
}
