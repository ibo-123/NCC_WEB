"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Layers, LogOut, Mail } from "lucide-react";
import { Card } from "@/components/ui/Card.js";
import { Badge } from "@/components/ui/Badge.js";
import { Button } from "@/components/ui/Button.js";
import { Callout } from "@/components/ui/Callout.js";
import { ThemeToggle } from "@/components/layout/ThemeToggle.js";
import { usePlatform } from "@/components/providers/PlatformProvider.js";

export default function AwaitingDivisionPage() {
  const router = useRouter();
  const { currentUser, store, logout } = usePlatform();

  return (
    <div className="ncc-ambient-glow flex min-h-screen flex-col items-center justify-center bg-bg px-4 py-10 text-fg">
      <div className="mb-4 flex w-full max-w-[540px] items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5 font-semibold text-fg no-underline">
          <Image
            src="/brand/ncc-logo.png"
            alt="NCC_DSA logo"
            width={34}
            height={34}
            className="size-[34px] rounded-[4px] object-cover ring-1 ring-white/15"
            priority
          />
          <div className="leading-tight">
            <span className="block font-mono text-sm font-bold tracking-tight">NCC_DSA</span>
            <span className="block text-[11px] font-medium text-muted">Nur Coders Community</span>
          </div>
        </Link>
        <ThemeToggle />
      </div>

      <Card className="w-full max-w-[540px] border-t-2 border-t-warning p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-10 place-items-center rounded-[3px] border border-warning/30 bg-warning-soft text-warning">
              <Layers aria-hidden="true" size={18} />
            </span>
            <div>
              <h1 className="m-0 text-xl font-semibold tracking-tight">Awaiting division</h1>
              <p className="m-0 text-sm text-muted">{currentUser?.name ?? "Student account"}</p>
            </div>
          </div>
          <Badge tone="warning" dot>
            Unassigned
          </Badge>
        </div>

        <Callout tone="warn" className="mt-4">
          Your account is active, but an administrator still needs to place you in Division 1 or
          Division 2. Lectures, contests, progress, and teams unlock after that assignment.
        </Callout>

        <dl className="mt-4 grid grid-cols-2 gap-3 rounded-[3px] border border-border bg-sunken p-4 text-sm max-[480px]:grid-cols-1">
          <div>
            <dt className="font-mono text-xs font-semibold tracking-wider text-muted uppercase">Email</dt>
            <dd className="m-0 mt-1 truncate font-semibold">{currentUser?.email ?? "—"}</dd>
          </div>
          <div>
            <dt className="font-mono text-xs font-semibold tracking-wider text-muted uppercase">Contact</dt>
            <dd className="m-0 mt-1 truncate font-semibold">{store.restrictedContactEmail ?? "dsa-heads@ncc.edu"}</dd>
          </div>
        </dl>

        <div className="mt-5 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              await logout();
              router.replace("/login");
            }}
          >
            <LogOut aria-hidden="true" size={14} />
            Sign out
          </Button>
          <ButtonLinkLike href={`mailto:${store.restrictedContactEmail ?? "dsa-heads@ncc.edu"}`} />
        </div>
      </Card>
    </div>
  );
}

function ButtonLinkLike({ href }) {
  return (
    <a
      href={href}
      className="inline-flex items-center gap-1.5 rounded-[3px] border border-border bg-card px-3.5 py-2 font-mono text-xs font-semibold text-fg no-underline hover:bg-sunken"
    >
      <Mail aria-hidden="true" size={14} />
      Contact DSA heads
    </a>
  );
}
