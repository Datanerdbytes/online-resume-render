"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditorPublicationControl } from "@/components/editor-publication-control";
import { ImportIntake } from "@/components/import-intake";
import { ProjectManager } from "@/components/project-manager";
import { ReviewPanel } from "@/components/review-panel";
import { StepNav } from "@/components/step-nav";
import {
  EditorEmptyState,
  EditorNotice,
  editorHeadingClass,
  editorPanelClass,
} from "@/components/editor/editor-primitives";
import {
  EditorAssistantPanel,
  type ProfileSuggestion,
} from "@/components/editor-assistant/editor-assistant-panel";
import {
  ContactTab,
  EducationTab,
  ExperienceTab,
  ProfileTab,
  ResumeUnavailableNotice,
  SkillsTab,
} from "@/components/resume-sections";
import type { ApiResume, Project } from "@/lib/api";
import { display, type ImportContext } from "@/lib/resume-import";
import {
  excludeReview,
  includeReadyReview,
  issues,
  label,
  PROFILE_SUGGESTED_FIELDS,
  sectionSummary,
  skipMatchedReview,
  type Review,
  type SectionSummary,
} from "@/lib/resume-review";
import {
  PORTFOLIO_STATUS_QUERY_KEY,
  PROJECTS_QUERY_KEY,
  RESUME_QUERY_KEY,
  useResume,
} from "@/lib/project-queries";
import {
  STEP_LABELS,
  STEPS,
  nextReviewStep,
  parseStep,
  sectionsForStep,
  stepHref,
  stepIndex,
  type Step,
  type StepEditControls,
} from "@/lib/resume-wizard";
import { useImportFlow } from "@/lib/use-import-flow";

// Only the name blocks publishing; headline/introduction warn instead.
const PUBLISH_FIELDS = ["name"] as const;

const descriptions: Record<Step, string> = {
  profile:
    "Start with your name. Headline and introduction are optional but recommended.",
  skills: "Group the tools and strengths you want people to see.",
  projects: "Show what you have built and how it works.",
  experience: "Add the roles that shaped your work.",
  education: "Add the qualifications you want to show.",
  contact: "Add the best way for people to reach you.",
  review: "Check each section, save your draft, then publish when ready.",
};

function attention(count: number): string {
  return `${count} required field${count === 1 ? "" : "s"} ${
    count === 1 ? "needs" : "need"
  } attention`;
}

type Props = {
  initialResume: ApiResume | null;
  initialProjects: Project[];
  initialListStatus: "ok" | "unavailable";
  initialContext: ImportContext | null;
  initialStep: Step;
  initialImport: boolean;
};

type PendingLeave =
  | { kind: "step"; next: Step }
  | { kind: "link"; href: string }
  | { kind: "pop"; href: string };

export function ResumeWizard({
  initialResume,
  initialProjects,
  initialListStatus,
  initialContext,
  initialStep,
  initialImport,
}: Props) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>(initialStep);
  const [intakeOpen, setIntakeOpen] = useState(
    initialImport || !initialResume?.profile
  );
  const handleSaved = useCallback(() => {
    setIntakeOpen(false);
    void queryClient.invalidateQueries({ queryKey: RESUME_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
    void queryClient.invalidateQueries({
      queryKey: PORTFOLIO_STATUS_QUERY_KEY,
    });
  }, [queryClient]);
  const flow = useImportFlow(initialContext, handleSaved);
  const resume = useResume(
    initialResume ? { initialData: initialResume } : undefined
  );
  const data = resume.data ?? initialResume;
  const reviewing = flow.reviews.length > 0;
  const context = flow.context;
  const ownerId = context?.status.owner_id ?? null;
  const liveContext = useMemo<ImportContext | null>(() => {
    if (!context || !data) return context;
    return {
      ...context,
      resume: {
        profile: (data.profile
          ? {
              id: data.profile.id,
              name: data.profile.name,
              headline: data.profile.headline,
              introduction: data.profile.introduction,
              about: data.profile.about,
              location: data.profile.location,
            }
          : null) as ImportContext["resume"]["profile"],
        contact: data.contact,
        skills: data.skills,
        experience: data.experience,
        education: data.education,
      },
    };
  }, [context, data]);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const previousReviews = useRef(0);

  // Semantic dirty state for the active step, reported by the step editor
  // itself, plus the save/discard controls the footer drives.
  const [stepDirty, setStepDirty] = useState(false);
  const [profileSuggestion, setProfileSuggestion] =
    useState<ProfileSuggestion | null>(null);
  const [savePending, setSavePending] = useState(false);
  const controlsRef = useRef<StepEditControls | null>(null);
  const handleStepDirty = useCallback((dirty: boolean) => {
    setStepDirty(dirty);
  }, []);
  const handleStepControls = useCallback(
    (controls: StepEditControls | null) => {
      controlsRef.current = controls;
    },
    []
  );

  const summaries = useMemo(
    () =>
      Object.fromEntries(
        STEPS.map((value) => [
          value,
          sectionSummary(liveContext, value, flow.reviews),
        ])
      ) as Record<Step, SectionSummary>,
    [liveContext, flow.reviews]
  );

  const publishMissing = reviewing
    ? flow.missing
    : PUBLISH_FIELDS.filter((key) => !display(data?.profile?.[key]).trim());
  const publishSuggested = reviewing
    ? flow.missingSuggested
    : PROFILE_SUGGESTED_FIELDS.filter(
        (key) => !display(data?.profile?.[key]).trim()
      );

  // One guard for every exit: in-wizard navigation, top-nav links, browser
  // back, and tab close. Armed for both manual unsaved edits and an open
  // import review.
  const guarded = (stepDirty && !reviewing) || flow.dirty;
  const [pendingLeave, setPendingLeave] = useState<PendingLeave | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmDiscardReview, setConfirmDiscardReview] = useState(false);
  const guardedRef = useRef(guarded);
  const lastUrlRef = useRef<string | null>(null);

  useEffect(() => {
    guardedRef.current = guarded;
  }, [guarded]);

  useEffect(() => {
    lastUrlRef.current = window.location.href;
  }, []);

  useEffect(() => {
    if (flow.reviews.length > 0 && previousReviews.current === 0) {
      stepHeading.current?.focus();
    }
    previousReviews.current = flow.reviews.length;
  }, [flow.reviews.length]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.get("step")) {
      url.searchParams.set("step", initialStep);
      window.history.replaceState(null, "", url);
    }
  }, [initialStep]);

  useEffect(() => {
    const onPop = () => {
      const popped = window.location.href;
      const last = lastUrlRef.current;
      if (!last || popped === last) return;
      if (guardedRef.current) {
        // A popstate cannot be cancelled: restore the current entry and ask
        // before the user's edit history is left behind.
        window.history.pushState(null, "", last);
        setPendingLeave({ kind: "pop", href: popped });
      } else {
        lastUrlRef.current = popped;
        setStep(parseStep(new URL(popped).searchParams.get("step")));
        setStepDirty(false);
        controlsRef.current = null;
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!guarded) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const navigate = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      if (event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>(
        "a[href]"
      );
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      if (!href || href.startsWith("#")) return;
      if (anchor.target && anchor.target !== "_self") return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      event.preventDefault();
      event.stopPropagation();
      setPendingLeave({
        kind: "link",
        href: url.pathname + url.search + url.hash,
      });
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", navigate, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", navigate, true);
    };
  }, [guarded]);

  async function saveStep() {
    const controls = controlsRef.current;
    if (!controls || savePending) return;
    setSavePending(true);
    try {
      await controls.save();
    } finally {
      setSavePending(false);
    }
  }

  function navigateToStep(next: Step) {
    setStep(next);
    setStepDirty(false);
    controlsRef.current = null;
    const href = stepHref(next);
    window.history.pushState(null, "", href);
    lastUrlRef.current = new URL(href, window.location.href).href;
    setTimeout(() => stepHeading.current?.focus(), 0);
  }

  function confirmLeave() {
    const target = pendingLeave;
    setPendingLeave(null);
    if (!target) return;
    if (target.kind === "step") {
      navigateToStep(target.next);
      return;
    }
    if (target.kind === "pop") {
      const url = new URL(target.href, window.location.href);
      lastUrlRef.current = url.href;
      if (url.pathname === "/admin/resume") {
        window.history.replaceState(null, "", url.href);
        setStep(parseStep(url.searchParams.get("step")));
        setStepDirty(false);
        controlsRef.current = null;
        setTimeout(() => stepHeading.current?.focus(), 0);
      } else {
        window.location.assign(url.href);
      }
      return;
    }
    // A full navigation guarantees in-memory edits are truly discarded.
    window.location.assign(target.href);
  }

  function go(next: Step) {
    if (next === step) return;
    if (guarded) {
      setPendingLeave({ kind: "step", next });
      return;
    }
    navigateToStep(next);
  }

  function stepReviews(value: Step) {
    const sections = sectionsForStep(value);
    return flow.reviews
      .map((review, index) => ({ review, index }))
      .filter(({ review }) => sections.includes(review.candidate.section));
  }

  function duplicateTargets(list: { review: Review; index: number }[]) {
    const counts = new Map<number, number>();
    for (const { review } of list)
      if (review.active && review.target != null)
        counts.set(review.target, (counts.get(review.target) ?? 0) + 1);
    return new Set(
      list
        .filter(
          ({ review }) =>
            review.active &&
            review.target != null &&
            (counts.get(review.target) ?? 0) > 1
        )
        .map(({ index }) => index)
    );
  }

  function blockingGuides(value: Step) {
    if (!context) return [];
    return stepReviews(value)
      .map(({ review, index }) => ({
        index,
        heading: `${label(review.candidate.section)} ${index + 1}`,
        problems: issues(review, context),
      }))
      .filter((guide) => guide.problems.length > 0);
  }

  function jumpTo(index: number) {
    const target = document.getElementById(`entry-${index}`);
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
  }

  function gapNotice(value: Step, summary: SectionSummary) {
    if (summary.status !== "needs-details") return null;
    const guides = blockingGuides(value);
    return (
      <EditorNotice tone="warning" className="space-y-2">
        <p>
          {summary.missingRequired > 0
            ? `${attention(summary.missingRequired)}.`
            : "Some imported values need review before saving."}{" "}
          You can still save a partial draft.
        </p>
        {guides.length > 0 && (
          <ul className="list-disc space-y-1 pl-5">
            {guides.map((guide) => (
              <li key={guide.index}>
                <button
                  type="button"
                  className="font-medium underline underline-offset-2"
                  onClick={() => jumpTo(guide.index)}
                >
                  {guide.heading}
                </button>
                : {guide.problems.join(" ")}
              </li>
            ))}
          </ul>
        )}
        {value === "profile" && publishMissing.length > 0 && (
          <p>Publishing also needs: {publishMissing.map(label).join(", ")}.</p>
        )}
        {value === "profile" && publishSuggested.length > 0 && (
          <p>
            Optional for now: {publishSuggested.map(label).join(", ")} is blank
            — you can publish without it and add it later.
          </p>
        )}
      </EditorNotice>
    );
  }

  function bulk(
    value: Step,
    transform: (review: Review, latest: ImportContext) => Review
  ) {
    flow.bulkUpdate(sectionsForStep(value), transform);
  }

  function reviewPanels(value: Step) {
    if (!context) return null;
    const list = stepReviews(value);
    if (!list.length) return null;
    const duplicates = duplicateTargets(list);
    const included = list.filter(({ review }) => review.active).length;
    return (
      <>
        <div
          className={`flex flex-wrap items-center justify-between gap-3 ${editorPanelClass} p-4 sm:p-5`}
        >
          <p role="status" className="text-sm text-muted-foreground">
            {list.length} detected · {included} included
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={flow.busy}
              onClick={() => bulk(value, includeReadyReview)}
            >
              Include all ready
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={flow.busy}
              onClick={() => bulk(value, skipMatchedReview)}
            >
              Skip matched
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={flow.busy}
              onClick={() => bulk(value, excludeReview)}
            >
              Exclude all
            </Button>
          </div>
        </div>
        {list.map(({ review, index }) => (
          <ReviewPanel
            key={index}
            review={review}
            index={index}
            context={context}
            candidates={flow.reviews.map((r) => r.candidate)}
            busy={flow.busy}
            duplicate={duplicates.has(index)}
            onChange={flow.update}
          />
        ))}
      </>
    );
  }

  function profileStep() {
    if (reviewing) {
      const continueStep: Step = nextReviewStep(summaries);
      return (
        <>
          <section className={`space-y-3 ${editorPanelClass} p-5 sm:p-6`}>
            <h3 className={`${editorHeadingClass} text-lg`}>Resume mapped</h3>
            <p className="text-sm">
              {flow.reviews.length}{" "}
              {flow.reviews.length === 1 ? "entry" : "entries"} extracted ·{" "}
              {flow.changes.length} selected for saving. Entries with required
              values are included by default; AI suggestions stay unselected.
            </p>
            <div className="flex flex-wrap gap-2">
              {/* Literal targets: react-hooks/refs rejects a computed step passed to go(). */}
              {continueStep !== "review" && (
                <Button
                  onClick={() => {
                    if (continueStep === "skills") go("skills");
                    else if (continueStep === "projects") go("projects");
                    else if (continueStep === "experience") go("experience");
                    else if (continueStep === "education") go("education");
                    else if (continueStep === "contact") go("contact");
                  }}
                >
                  Continue to {STEP_LABELS[continueStep]}
                </Button>
              )}
              <Button variant="outline" onClick={() => go("review")}>
                Review and save
              </Button>
            </div>
          </section>
          {gapNotice("profile", summaries.profile)}
          <p className={`${editorPanelClass} p-4 text-sm sm:p-5`}>
            <strong>Required before publishing:</strong>{" "}
            {publishMissing.length
              ? publishMissing.map(label).join(", ")
              : "your name is present."}{" "}
            You can save a partial draft.
            {publishSuggested.length > 0 &&
              " Headline and introduction are optional and can be added later."}
          </p>
          {stepReviews("profile").length ? (
            reviewPanels("profile")
          ) : (
            <EditorEmptyState>
              No profile details were detected. Save whatever was found, then
              add your name in this step (headline and introduction are
              optional).
            </EditorEmptyState>
          )}
        </>
      );
    }
    if (intakeOpen)
      return (
        <>
          <ImportIntake
            context={context}
            file={flow.file}
            onFile={flow.setFile}
            consent={flow.consent}
            onConsent={flow.setConsent}
            busy={flow.busy}
            reviewing={reviewing}
            analyzing={flow.analyzing}
            localText={flow.localText}
            onReadLocally={() => void flow.readLocally()}
            onAnalyze={() => void flow.analyze()}
            onCancel={flow.cancel}
            onClearLocalText={flow.clearLocalText}
          />
          <div>
            <Button
              variant="outline"
              disabled={flow.busy}
              onClick={() => setIntakeOpen(false)}
            >
              Enter details manually instead
            </Button>
          </div>
        </>
      );
    return (
      <>
        <p className={`${editorPanelClass} p-4 text-sm sm:p-5`}>
          <strong>Required before publishing:</strong>{" "}
          {publishMissing.length
            ? publishMissing.map(label).join(", ")
            : "your name is present."}{" "}
          You can save a partial draft.
          {publishSuggested.length > 0 &&
            " Headline and introduction are optional and can be added later."}
        </p>
        <div className="space-y-1">
          <div>
            <Button
              variant="outline"
              disabled={!context}
              onClick={() => setIntakeOpen(true)}
            >
              Import a resume
            </Button>
          </div>
          {!context && (
            <p role="status" className="text-sm text-muted-foreground">
              Resume import is unavailable right now. You can keep editing
              manually.
            </p>
          )}
        </div>
        <EditorAssistantPanel
          profile={data?.profile ?? null}
          onApply={setProfileSuggestion}
        />
        <ProfileTab
          profile={data?.profile ?? null}
          unavailable={!data}
          ownerId={ownerId}
          onDirtyChange={handleStepDirty}
          onControls={handleStepControls}
          suggestion={profileSuggestion}
        />
      </>
    );
  }

  function skillsStep() {
    if (reviewing)
      return (
        <>
          {gapNotice("skills", summaries.skills)}
          {stepReviews("skills").length ? (
            reviewPanels("skills")
          ) : (
            <EditorEmptyState>
              No skills were detected in this file. Add them in the Skills step
              after saving, or try another file.
            </EditorEmptyState>
          )}
        </>
      );
    return (
      <SkillsTab
        skills={data?.skills ?? []}
        unavailable={!data}
        onDirtyChange={handleStepDirty}
        onControls={handleStepControls}
      />
    );
  }

  function projectsStep() {
    if (reviewing)
      return (
        <>
          {gapNotice("projects", summaries.projects)}
          {stepReviews("projects").length ? (
            reviewPanels("projects")
          ) : (
            <EditorEmptyState>
              No projects were detected in this file. Add them in the Projects
              step after saving, or try another file.
            </EditorEmptyState>
          )}
        </>
      );
    return (
      <ProjectManager
        initialProjects={initialProjects}
        initialListStatus={initialListStatus}
        headingLevel="h3"
        ownerId={ownerId}
        onDirtyChange={handleStepDirty}
        onControls={handleStepControls}
      />
    );
  }

  function experienceStep() {
    if (reviewing)
      return (
        <>
          {gapNotice("experience", summaries.experience)}
          {stepReviews("experience").length ? (
            reviewPanels("experience")
          ) : (
            <EditorEmptyState>
              No experience was detected in this file. Add it in the Experience
              step after saving, or try another file.
            </EditorEmptyState>
          )}
        </>
      );
    return (
      <ExperienceTab
        experience={data?.experience ?? []}
        unavailable={!data}
        ownerId={ownerId}
        onDirtyChange={handleStepDirty}
        onControls={handleStepControls}
      />
    );
  }

  function educationStep() {
    if (reviewing)
      return (
        <>
          {gapNotice("education", summaries.education)}
          {stepReviews("education").length ? (
            reviewPanels("education")
          ) : (
            <EditorEmptyState>
              No education was detected in this file. Add it in the Education
              step after saving, or try another file.
            </EditorEmptyState>
          )}
        </>
      );
    return (
      <EducationTab
        education={data?.education ?? []}
        unavailable={!data}
        onDirtyChange={handleStepDirty}
        onControls={handleStepControls}
      />
    );
  }

  function contactStep() {
    if (reviewing)
      return (
        <>
          {gapNotice("contact", summaries.contact)}
          {stepReviews("contact").length ? (
            reviewPanels("contact")
          ) : (
            <EditorEmptyState>
              No contact details were detected in this file. Add email and phone
              in the Contact step after saving.
            </EditorEmptyState>
          )}
        </>
      );
    return (
      <ContactTab
        contact={data?.contact ?? null}
        unavailable={!data}
        onDirtyChange={handleStepDirty}
        onControls={handleStepControls}
      />
    );
  }

  function reviewStep() {
    if (reviewing)
      return (
        <section className={`space-y-4 ${editorPanelClass} p-5 sm:p-6`}>
          <h2 className={`${editorHeadingClass} text-xl`}>
            Review before saving
          </h2>
          <p>
            Existing values are kept by default. Select entries and fields to
            import. Lists add to existing items; no existing records are
            deleted. AI suggestions start unselected.
          </p>
          <p>
            <strong>Required before publishing:</strong>{" "}
            {publishMissing.length
              ? `${publishMissing.map(label).join(", ")} still missing.`
              : "your name is present."}{" "}
            You can save a partial draft.
            {publishSuggested.length > 0 &&
              " Headline and introduction are optional and can be added later."}
          </p>
          <ul className="list-disc pl-5 text-sm">
            {STEPS.filter((value) => value !== "review").map((value) => {
              const summary = summaries[value];
              return (
                <li key={value}>
                  {STEP_LABELS[value]}: {summary.saved} saved,{" "}
                  {summary.accepted} selected from this file
                  {summary.missingRequired
                    ? `, ${attention(summary.missingRequired)}`
                    : ""}
                  {summary.blocking.length
                    ? `, ${summary.blocking.length} blocking issue${
                        summary.blocking.length === 1 ? "" : "s"
                      }`
                    : ""}
                  .
                </li>
              );
            })}
          </ul>
          <Button
            variant="outline"
            disabled={flow.busy || flow.refreshing}
            onClick={() => void flow.refresh()}
          >
            {flow.refreshing ? "Refreshing…" : "Refresh existing values"}
          </Button>
          {flow.stale && (
            <p role="alert">
              The draft changed. Refresh existing values before saving.
            </p>
          )}
          {flow.notes.length > 0 && (
            <div>
              <h3 className="font-semibold">Not imported</h3>
              <p>
                These details do not have matching fields. Keep a copy if you
                need them.
              </p>
              <ul className="list-disc pl-5">
                {flow.notes.map((note, index) => (
                  <li key={index}>{note}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            This review lives in this browser tab only. Reloading discards
            pending selections; nothing is saved until you save below.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={
                flow.busy ||
                flow.refreshing ||
                flow.stale ||
                !flow.changes.length ||
                flow.problems.length > 0
              }
              onClick={() => void flow.save()}
            >
              {flow.busy
                ? "Saving…"
                : `Save selected changes (${flow.changes.length} ${
                    flow.changes.length === 1 ? "entry" : "entries"
                  })`}
            </Button>
            <Button
              variant="outline"
              disabled={flow.busy}
              onClick={() => setConfirmDiscardReview(true)}
            >
              Discard review
            </Button>
          </div>
        </section>
      );
    const savedProfile =
      publishMissing.length === 0
        ? "Your name is present."
        : publishMissing.map(label).join(", ");
    return (
      <section className={`space-y-4 ${editorPanelClass} p-5 sm:p-6`}>
        <h2 className={`${editorHeadingClass} text-xl`}>Review and publish</h2>
        {flow.saved && (
          <div role="status" className="space-y-2">
            <h3 className="font-semibold">Saved to your private draft</h3>
            <ul>
              {Object.entries(flow.counts).map(([section, count]) => (
                <li key={section}>
                  {label(section)}: {count} {count === 1 ? "entry" : "entries"}{" "}
                  applied
                </li>
              ))}
            </ul>
          </div>
        )}
        <p>
          <strong>Required before publishing:</strong> {savedProfile}{" "}
          {publishMissing.length > 0
            ? "You can keep a partial draft and complete these later."
            : publishSuggested.length > 0
              ? "Headline and introduction are optional — your draft is ready to preview and publish."
              : "Your draft is ready to preview."}
        </p>
        <ul className="list-disc pl-5 text-sm">
          {STEPS.filter((value) => value !== "review").map((value) => {
            const summary = summaries[value];
            return (
              <li key={value}>
                {STEP_LABELS[value]}: {summary.saved} saved
                {summary.missingRequired
                  ? `, ${attention(summary.missingRequired)}`
                  : ""}
                .
              </li>
            );
          })}
        </ul>
        <p className="text-sm text-muted-foreground">
          Saving keeps your work private. Publishing makes it visible to
          visitors — use the Publish button above, or Preview first.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild>
            <Link href="/admin/preview">Preview portfolio</Link>
          </Button>
          <Button variant="outline" onClick={() => go("profile")}>
            Edit profile
          </Button>
          <Button
            variant="outline"
            disabled={!context}
            onClick={() => {
              setIntakeOpen(true);
              go("profile");
            }}
          >
            Import a resume
          </Button>
        </div>
        {!context && (
          <p role="status">
            Resume import is unavailable right now. You can keep editing
            manually.
          </p>
        )}
      </section>
    );
  }

  function stepFooter() {
    const index = stepIndex(step);
    const previous = index > 0 ? STEPS[index - 1] : null;
    const next = index < STEPS.length - 1 ? STEPS[index + 1] : null;
    const complete = STEPS.slice(0, -1).filter(
      (value) => summaries[value].status === "complete"
    ).length;
    const dirty = stepDirty && !reviewing;
    return (
      <nav
        aria-label="Step actions"
        className={`sticky bottom-3 z-10 flex flex-col items-stretch gap-2 ${editorPanelClass} p-3 shadow-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {previous && (
            <Button variant="outline" onClick={() => go(previous)}>
              Back: {STEP_LABELS[previous]}
            </Button>
          )}
          {dirty && (
            <div
              role="status"
              className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 px-3 py-1.5"
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full bg-amber-500"
                />
                Unsaved changes
              </span>
              <Button
                size="sm"
                onClick={() => void saveStep()}
                disabled={savePending}
              >
                {savePending ? "Saving…" : "Save changes"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirmDiscard(true)}
                disabled={savePending}
              >
                Discard
              </Button>
            </div>
          )}
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {reviewing
            ? `${flow.changes.length} of ${flow.reviews.length} entries selected`
            : `${complete} of ${STEPS.length - 1} sections complete${
                resume.isFetching ? " · Refreshing…" : ""
              }`}
        </p>
        <div className="flex flex-wrap gap-2 [&>button]:max-sm:w-full sm:justify-end">
          {reviewing && next !== null && next !== "review" && (
            <Button variant="outline" onClick={() => go("review")}>
              Review and save
            </Button>
          )}
          {next && (
            <Button onClick={() => go(next)}>
              {next === "review"
                ? "Review and save"
                : `Next: ${STEP_LABELS[next]}`}
            </Button>
          )}
        </div>
      </nav>
    );
  }

  const leaveDescription = reviewing
    ? "Your unsaved import review will be discarded if you leave."
    : "Your unsaved edits on this step will be discarded. Save them first to keep your work.";

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start lg:gap-8">
        <div className="space-y-5 lg:sticky lg:top-24">
          <div>
            <h1 className={`${editorHeadingClass} text-3xl sm:text-4xl`}>
              Resume
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Work through one section at a time, then save your private draft.
              Nothing is published until you choose to publish.
            </p>
          </div>
          <StepNav step={step} summaries={summaries} onSelect={go} />
          <EditorPublicationControl
            reviewing={reviewing}
            savePending={savePending}
          />
        </div>
        <div className="min-w-0 space-y-6">
          {flow.stage || flow.analyzing ? (
            <p role="status" aria-live="polite">
              {flow.stage}
              {flow.analyzing ? ` · ${flow.elapsed}s elapsed` : ""}
            </p>
          ) : null}
          {flow.error ? (
            <p role="alert" className="text-destructive">
              {flow.error}
            </p>
          ) : null}
          <div className="space-y-6">
            {!data && !reviewing && <ResumeUnavailableNotice />}
            <section aria-labelledby="step-heading" className="space-y-6">
              <div>
                <h2
                  id="step-heading"
                  ref={stepHeading}
                  tabIndex={-1}
                  className={`rounded ${editorHeadingClass} text-2xl focus-visible:outline-2 focus-visible:outline-offset-4`}
                >
                  {STEP_LABELS[step]}
                </h2>
                <p className="text-muted-foreground">{descriptions[step]}</p>
              </div>
              {step === "profile" && profileStep()}
              {step === "skills" && skillsStep()}
              {step === "projects" && projectsStep()}
              {step === "experience" && experienceStep()}
              {step === "education" && educationStep()}
              {step === "contact" && contactStep()}
              {step === "review" && reviewStep()}
            </section>
          </div>
          {stepFooter()}
        </div>
      </div>
      <ConfirmDialog
        open={pendingLeave !== null}
        title="Leave with unsaved changes?"
        description={leaveDescription}
        confirmLabel="Discard and leave"
        cancelLabel="Keep editing"
        onConfirm={confirmLeave}
        onCancel={() => setPendingLeave(null)}
        pending={false}
      />
      <ConfirmDialog
        open={confirmDiscard}
        title="Discard unsaved changes on this step?"
        description="Your edits on this step will be lost. This cannot be undone."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={() => {
          setConfirmDiscard(false);
          controlsRef.current?.discard();
        }}
        onCancel={() => setConfirmDiscard(false)}
        pending={false}
      />
      <ConfirmDialog
        open={confirmDiscardReview}
        title="Discard this review?"
        description="Your existing draft will be kept; the pending import selections will be lost."
        confirmLabel="Discard review"
        cancelLabel="Keep reviewing"
        onConfirm={() => {
          setConfirmDiscardReview(false);
          flow.discard();
        }}
        onCancel={() => setConfirmDiscardReview(false)}
        pending={flow.busy}
      />
    </div>
  );
}
