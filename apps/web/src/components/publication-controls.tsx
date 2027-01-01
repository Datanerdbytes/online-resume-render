"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ShareLinkButton } from "@/components/share-link-button";
import { isPortfolioStatus, type PortfolioStatus } from "@/lib/portfolio";
import { publicationFailure } from "@/lib/project-queries";

const PUBLISH_TIMEOUT_MS = 80000;

export function PublicationControls({ initial }: { initial: PortfolioStatus }) {
  const [status, setStatus] = useState(initial);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const active = useRef(false);
  const router = useRouter();

  async function update(action: "publish" | "unpublish") {
    if (active.current) return;
    active.current = true;
    setPending(true);
    setMessage("");
    setFailed(false);
    try {
      // The preview's server-rendered revision can be stale after an import or
      // an edit saved in another tab. Read the current saved revision and
      // completeness immediately before publishing instead of using the cached
      // initial prop. If this read fails, no publish request is attempted.
      const latestResponse = await fetch("/api/portfolio", {
        cache: "no-store",
        signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
        headers: { "X-Requested-With": "online-resume-admin" },
      });
      if (!latestResponse.ok)
        throw new Error(publicationFailure(latestResponse.status));
      const latest: unknown = await latestResponse.json();
      if (!isPortfolioStatus(latest))
        throw new Error(
          "We couldn’t confirm publication. Refresh to check its status."
        );
      setStatus(latest);
      if (action === "publish" && !latest.has_name)
        throw new Error(publicationFailure(400));
      const response = await fetch(`/api/portfolio/${action}`, {
        method: "POST",
        cache: "no-store",
        signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "online-resume-admin",
        },
        body: JSON.stringify({ revision: latest.revision }),
      });
      if (!response.ok) {
        throw new Error(publicationFailure(response.status));
      }
      const data: unknown = await response.json();
      if (!isPortfolioStatus(data))
        throw new Error(
          "We couldn’t confirm publication. Refresh to check its status."
        );
      setStatus(data);
      setConfirm(false);
      setConfirmPublish(false);
      setMessage(
        action === "publish"
          ? "Your saved portfolio is now published. You can share its public link."
          : "Your portfolio is unpublished. Your draft is still available here."
      );
      router.refresh();
    } catch (error) {
      setFailed(true);
      setMessage(
        error instanceof Error && error.name === "Error"
          ? error.message
          : "We couldn’t confirm publication. Refresh the preview to check its status. Your draft is saved."
      );
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  return (
    <section
      className="space-y-4 rounded-xl border bg-card p-5 print:hidden"
      aria-label="Publication"
    >
      <h2 className="text-xl font-semibold">
        {status.is_published ? "Your portfolio is live" : "Private draft"}
      </h2>
      <p className="text-sm text-muted-foreground">
        {status.is_published
          ? status.has_unpublished_changes
            ? "You have saved changes that are not public yet."
            : "Your published portfolio matches your saved draft."
          : "Only you can see your saved draft. Publish when you’re ready to share it."}
      </p>
      <p className="text-sm">
        This preview includes saved changes. Save any open editor forms before
        publishing.
      </p>
      {!status.has_name ? (
        <p className="text-sm">
          Add your name in{" "}
          <Link className="underline" href="/admin/resume">
            Resume
          </Link>{" "}
          before publishing.
        </p>
      ) : (
        !status.profile_complete && (
          <p className="text-sm">
            Your headline and introduction are blank, so the public page will
            omit them for now. You can add them later in{" "}
            <Link className="underline" href="/admin/resume">
              Resume
            </Link>{" "}
            — publishing is still allowed.
          </p>
        )
      )}
      <div className="flex flex-wrap gap-3">
        <Button
          size="lg"
          disabled={
            pending ||
            !status.has_name ||
            (status.is_published && !status.has_unpublished_changes)
          }
          onClick={() => {
            // Blank headline/introduction publishes with a warning, not a block.
            if (status.has_name && !status.profile_complete) {
              setConfirmPublish(true);
            } else {
              void update("publish");
            }
          }}
        >
          {pending
            ? "Updating…"
            : status.is_published
              ? "Publish saved changes"
              : "Publish portfolio"}
        </Button>
        <Button
          size="lg"
          variant="outline"
          disabled={pending}
          onClick={() => router.refresh()}
        >
          Refresh preview
        </Button>
        {status.is_published && (
          <>
            <ShareLinkButton path={`/u/${status.owner_id}`} />
            <Button asChild size="lg" variant="outline">
              <Link href={`/u/${status.owner_id}`}>View live portfolio</Link>
            </Button>
            <Button
              size="lg"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirm(true)}
            >
              Unpublish
            </Button>
          </>
        )}
      </div>
      <p role={failed ? "alert" : "status"} className="text-sm">
        {message}
      </p>
      <ConfirmDialog
        open={confirm}
        title="Unpublish your portfolio?"
        description="Visitors will no longer be able to view your portfolio. Your saved draft remains available, and you can publish it again later."
        confirmLabel="Unpublish"
        pendingLabel="Unpublishing…"
        cancelLabel="Keep published"
        pending={pending}
        onConfirm={() => void update("unpublish")}
        onCancel={() => {
          if (!pending) setConfirm(false);
        }}
      />
      <ConfirmDialog
        open={confirmPublish}
        title="Publish with a blank headline and introduction?"
        description="Visitors will see your name and saved sections, but no headline or introduction until you add them. Your draft stays editable after publishing."
        confirmLabel="Publish anyway"
        pendingLabel="Publishing…"
        cancelLabel="Keep editing"
        pending={pending}
        onConfirm={() => void update("publish")}
        onCancel={() => {
          if (!pending) setConfirmPublish(false);
        }}
      />
    </section>
  );
}
