"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { PlatformShell } from "@/components/layout/PlatformShell.js";
import { PageHeader } from "@/components/layout/AppShell.js";
import { Badge } from "@/components/ui/Badge.js";
import { Button } from "@/components/ui/Button.js";
import { Callout } from "@/components/ui/Callout.js";
import { Field } from "@/components/ui/Field.js";
import { Modal } from "@/components/ui/Modal.js";
import { SearchInput } from "@/components/ui/SearchInput.js";
import { ResponsiveTable } from "@/components/ui/ResponsiveTable.js";
import { usePlatform } from "@/components/providers/PlatformProvider.js";
import { parseProblemImportText } from "@/lib/domain/problemImport.js";
import { divisionLabel } from "@/lib/domain/division.js";
import { statusToTone } from "@/lib/status.js";

const EMPTY_EDIT = {
  id: null,
  title: "",
  topicId: "",
  platform: "codeforces",
  value: "10",
  url: "",
  contestId: "",
  index: "A",
  titleSlug: "",
  status: "published",
};

const EMPTY_BULK = {
  topicId: "",
  platform: "codeforces",
  value: "10",
  status: "published",
  paste: "",
};

export default function AdminProblemsPage() {
  const { store, saveProblem, saveProblemsBulk, deleteProblem } = usePlatform();
  const [query, setQuery] = useState("");
  const [topicFilter, setTopicFilter] = useState("all");
  const [platformFilter, setPlatformFilter] = useState("all");
  const [divisionFilter, setDivisionFilter] = useState("all");

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulk, setBulk] = useState(EMPTY_BULK);
  const [bulkError, setBulkError] = useState("");
  const [bulkPreviewErrors, setBulkPreviewErrors] = useState([]);
  const [bulkSaving, setBulkSaving] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_EDIT);
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return store.problems.filter((p) => {
      if (topicFilter !== "all" && p.topicId !== topicFilter) return false;
      if (platformFilter !== "all" && p.platform !== platformFilter) return false;
      if (divisionFilter !== "all" && p.division !== divisionFilter) return false;
      if (q && !p.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [store.problems, query, topicFilter, platformFilter, divisionFilter]);

  const preview = useMemo(() => {
    if (!bulk.paste.trim()) return { items: [], errors: [] };
    return parseProblemImportText(bulk.paste, bulk.platform);
  }, [bulk.paste, bulk.platform]);

  function openBulk() {
    setBulk({
      ...EMPTY_BULK,
      topicId: store.topics[0]?.id ?? "",
    });
    setBulkError("");
    setBulkPreviewErrors([]);
    setBulkOpen(true);
  }

  function openEdit(p) {
    setForm({
      id: p.id,
      title: p.title,
      topicId: p.topicId,
      platform: p.platform,
      value: p.value ? String(p.value) : "",
      url: p.url,
      contestId: p.externalRef?.contestId ? String(p.externalRef.contestId) : "",
      index: p.externalRef?.index ?? "A",
      titleSlug: p.externalRef?.titleSlug ?? "",
      status: p.status,
    });
    setFormError("");
    setEditOpen(true);
  }

  async function handleBulkSave(e) {
    e.preventDefault();
    setBulkError("");
    setBulkPreviewErrors([]);

    if (!bulk.topicId) {
      setBulkError("Select a topic first.");
      return;
    }

    const parsed = parseProblemImportText(bulk.paste, bulk.platform);
    if (parsed.errors.length) {
      setBulkPreviewErrors(parsed.errors);
      setBulkError("Fix invalid lines before saving.");
      return;
    }
    if (!parsed.items.length) {
      setBulkError(
        bulk.platform === "codeforces"
          ? "Paste at least one Codeforces problem (e.g. 750A or a problemset URL)."
          : "Paste at least one LeetCode slug or problem URL.",
      );
      return;
    }
    if (parsed.items.length > 50) {
      setBulkError("You can add at most 50 problems at once.");
      return;
    }

    setBulkSaving(true);
    try {
      const res = await saveProblemsBulk({
        topicId: bulk.topicId,
        platform: bulk.platform,
        value: bulk.value,
        status: bulk.status,
        items: parsed.items,
      });
      if (!res?.ok) {
        setBulkError(res?.error ?? "Unable to save problems.");
        return;
      }
      setBulkOpen(false);
    } finally {
      setBulkSaving(false);
    }
  }

  async function handleEditSave(e) {
    e.preventDefault();
    if (!form.title.trim() || !form.url.trim()) {
      setFormError("Provide a problem title and external URL.");
      return;
    }
    const res = await saveProblem(form);
    if (!res?.ok) {
      setFormError(res?.error ?? "Unable to save problem.");
      return;
    }
    setEditOpen(false);
  }

  return (
    <PlatformShell
      mode="admin"
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Problems" }]}
    >
      <PageHeader
        title="Practice Problems"
        description="Bulk-add Codeforces or LeetCode problems to a topic. Division is inherited from the topic."
        actions={
          <Button onClick={openBulk} disabled={!store.topics.length}>
            <Plus aria-hidden="true" size={16} />
            Add problems
          </Button>
        }
      />

      {!store.topics.length ? (
        <Callout tone="warn" title="Create a topic first">
          Problems must belong to a topic. Add a Division 1 or Division 2 topic before importing problems.
        </Callout>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput value={query} onChange={setQuery} placeholder="Search problem title..." label="Search problems" />
        <select
          aria-label="Filter by division"
          value={divisionFilter}
          onChange={(e) => setDivisionFilter(e.target.value)}
          className="h-10 rounded-[2px] border border-border-strong bg-surface px-3 font-mono text-[13px] text-fg"
        >
          <option value="all">All divisions</option>
          <option value="div1">Division 1</option>
          <option value="div2">Division 2</option>
        </select>
        <select
          aria-label="Filter by topic"
          value={topicFilter}
          onChange={(e) => setTopicFilter(e.target.value)}
          className="h-10 rounded-[2px] border border-border-strong bg-surface px-3 font-mono text-[13px] text-fg"
        >
          <option value="all">All topics</option>
          {store.topics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({divisionLabel(t.division)})
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by platform"
          value={platformFilter}
          onChange={(e) => setPlatformFilter(e.target.value)}
          className="h-10 rounded-[2px] border border-border-strong bg-surface px-3 font-mono text-[13px] text-fg"
        >
          <option value="all">All platforms</option>
          <option value="codeforces">Codeforces</option>
          <option value="leetcode">LeetCode</option>
        </select>
      </div>

      <ResponsiveTable
        caption="Practice problems"
        rows={filtered}
        empty="No problems match your filters."
        columns={[
          {
            key: "title",
            header: "Problem",
            render: (p) => (
              <div>
                <div className="font-semibold text-fg">{p.title}</div>
                <div className="font-mono text-xs text-muted">
                  {p.externalRef?.contestId
                    ? `CF ${p.externalRef.contestId}${p.externalRef.index}`
                    : p.externalRef?.titleSlug}
                </div>
              </div>
            ),
          },
          {
            key: "topic",
            header: "Topic",
            render: (p) => (
              <span className="text-fg-2">
                {store.topics.find((t) => t.id === p.topicId)?.name ?? p.topicId}
              </span>
            ),
          },
          {
            key: "division",
            header: "Division",
            render: (p) => <Badge tone="neutral">{divisionLabel(p.division)}</Badge>,
          },
          {
            key: "platform",
            header: "Platform",
            render: (p) => <span className="capitalize text-fg-2">{p.platform}</span>,
          },
          {
            key: "value",
            header: "Points",
            align: "right",
            render: (p) => <span className="font-mono tabular-nums">{p.value ?? "—"}</span>,
          },
          {
            key: "status",
            header: "Status",
            render: (p) => <Badge tone={statusToTone(p.status)}>{p.status}</Badge>,
          },
          {
            key: "actions",
            header: "Actions",
            align: "right",
            render: (p) => (
              <div className="inline-flex flex-wrap justify-end gap-1.5">
                {p.status === "draft" ? (
                  <Button
                    size="sm"
                    onClick={() =>
                      saveProblem({
                        ...p,
                        contestId: p.externalRef?.contestId,
                        index: p.externalRef?.index,
                        titleSlug: p.externalRef?.titleSlug,
                        status: "published",
                      })
                    }
                  >
                    Publish
                  </Button>
                ) : null}
                <Button size="sm" variant="outline" onClick={() => openEdit(p)}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" aria-label={`Delete ${p.title}`} onClick={() => setDeleteTarget(p)}>
                  <Trash2 aria-hidden="true" size={14} />
                </Button>
              </div>
            ),
          },
        ]}
      />

      <Modal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Add problems"
        maxWidth="max-w-[640px]"
      >
        <form onSubmit={handleBulkSave} className="flex flex-col gap-4">
          {bulkError ? (
            <Callout tone="danger" role="alert">
              {bulkError}
            </Callout>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Topic"
              as="select"
              value={bulk.topicId}
              onChange={(e) => setBulk((f) => ({ ...f, topicId: e.target.value }))}
              hint="Division comes from the topic"
            >
              {store.topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({divisionLabel(t.division)})
                </option>
              ))}
            </Field>

            <Field
              label="Platform"
              as="select"
              value={bulk.platform}
              onChange={(e) => setBulk((f) => ({ ...f, platform: e.target.value, paste: "" }))}
            >
              <option value="codeforces">Codeforces</option>
              <option value="leetcode">LeetCode</option>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Weight (points)"
              type="number"
              value={bulk.value}
              onChange={(e) => setBulk((f) => ({ ...f, value: e.target.value }))}
              hint="Applied to every problem in this batch"
            />
            <Field
              label="Status"
              as="select"
              value={bulk.status}
              onChange={(e) => setBulk((f) => ({ ...f, status: e.target.value }))}
            >
              <option value="published">Published</option>
              <option value="draft">Draft</option>
            </Field>
          </div>

          <Field
            label={bulk.platform === "codeforces" ? "Codeforces problems (one per line)" : "LeetCode problems (one per line)"}
            as="textarea"
            value={bulk.paste}
            onChange={(e) => setBulk((f) => ({ ...f, paste: e.target.value }))}
            placeholder={
              bulk.platform === "codeforces"
                ? "750A New Year and Hurry\n4A Watermelon\nhttps://codeforces.com/problemset/problem/71/A"
                : "two-sum\nhttps://leetcode.com/problems/longest-increasing-subsequence/"
            }
            hint={
              bulk.platform === "codeforces"
                ? "Use 750A, 750/A Title, or a Codeforces problem URL. Up to 50 lines."
                : "Use a title slug or LeetCode problem URL. Up to 50 lines."
            }
          />

          {bulkPreviewErrors.length ? (
            <Callout tone="danger" title="Invalid lines">
              <ul className="m-0 list-disc pl-4">
                {bulkPreviewErrors.slice(0, 8).map((err) => (
                  <li key={`${err.line}-${err.message}`}>
                    Line {err.line}: {err.message}
                  </li>
                ))}
              </ul>
            </Callout>
          ) : null}

          {preview.items.length ? (
            <div className="rounded-[3px] border border-border bg-sunken p-3">
              <div className="mb-2 text-xs font-semibold tracking-wider text-muted uppercase">
                Preview · {preview.items.length} problem{preview.items.length === 1 ? "" : "s"}
              </div>
              <ul className="m-0 max-h-40 list-none space-y-1 overflow-auto p-0 font-mono text-[12px] text-fg-2">
                {preview.items.slice(0, 20).map((item, idx) => (
                  <li key={`${item.url}-${idx}`}>
                    {item.externalRef?.contestId
                      ? `${item.externalRef.contestId}${item.externalRef.index}`
                      : item.externalRef?.titleSlug}{" "}
                    · {item.title}
                  </li>
                ))}
                {preview.items.length > 20 ? (
                  <li className="text-muted">…and {preview.items.length - 20} more</li>
                ) : null}
              </ul>
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setBulkOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={bulkSaving}>
              {preview.items.length > 1
                ? `Add ${preview.items.length} problems`
                : preview.items.length === 1
                  ? "Add 1 problem"
                  : "Add problems"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit problem"
        maxWidth="max-w-[560px]"
      >
        <form onSubmit={handleEditSave} className="flex flex-col gap-4">
          <Field
            label="Title"
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            error={formError}
            placeholder="e.g. Binary Search on Monotonic Function"
          />

          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              label="Topic"
              as="select"
              value={form.topicId}
              onChange={(e) => setForm((f) => ({ ...f, topicId: e.target.value }))}
              hint="Division comes from the topic"
            >
              {store.topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({divisionLabel(t.division)})
                </option>
              ))}
            </Field>

            <Field
              label="Platform"
              as="select"
              value={form.platform}
              onChange={(e) => setForm((f) => ({ ...f, platform: e.target.value }))}
            >
              <option value="codeforces">Codeforces</option>
              <option value="leetcode">LeetCode</option>
            </Field>

            <Field
              label="Weight (points)"
              type="number"
              value={form.value}
              onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))}
            />
          </div>

          <Field
            label="Problem URL"
            type="url"
            value={form.url}
            onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
            placeholder="https://codeforces.com/problemset/problem/..."
          />

          {form.platform === "codeforces" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Codeforces Contest ID"
                type="number"
                value={form.contestId}
                onChange={(e) => setForm((f) => ({ ...f, contestId: e.target.value }))}
                placeholder="1324"
              />
              <Field
                label="Problem Index"
                value={form.index}
                onChange={(e) => setForm((f) => ({ ...f, index: e.target.value.toUpperCase() }))}
                placeholder="C"
              />
            </div>
          ) : (
            <Field
              label="LeetCode Title Slug"
              value={form.titleSlug}
              onChange={(e) => setForm((f) => ({ ...f, titleSlug: e.target.value }))}
              placeholder="longest-increasing-subsequence"
            />
          )}

          <Field
            label="Status"
            as="select"
            value={form.status}
            onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
          >
            <option value="published">Published</option>
            <option value="draft">Draft</option>
          </Field>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save changes</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={`Delete "${deleteTarget?.title}"?`}
        description="Removes the problem from practice sets."
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                if (deleteTarget) await deleteProblem(deleteTarget.id);
                setDeleteTarget(null);
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </PlatformShell>
  );
}
