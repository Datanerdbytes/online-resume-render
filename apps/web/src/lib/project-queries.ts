import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import type {
  ApiResume,
  ApiProfile,
  ApiSkillGroup,
  ApiSkillItem,
  ApiExperience,
  ApiEducation,
  ApiContact,
  ApiContactLink,
  Project,
  ProjectsResponse,
} from "@/lib/api";
import {
  isProject,
  isProjectsResponse,
  failure,
} from "@/lib/project-management";
import { isPortfolioStatus, type PortfolioStatus } from "@/lib/portfolio";
import {
  AVATAR_PATH,
  AVATAR_MAX_BYTES,
  BANNER_PATH,
  type ProfileImageKind,
  validateScreenshotFile,
} from "@/lib/avatar";
import { PROFILE_IMAGE_REQUEST_TIMEOUT_MS } from "@/lib/api";

export const PROJECTS_QUERY_KEY = ["projects"];
export const RESUME_QUERY_KEY = ["resume"];

export function resumeFailure(status: number): string {
  switch (status) {
    case 400:
      return "The resume values were rejected. Check the fields and try again.";
    case 401:
    case 403:
      return "Your session could not be verified. Sign in again, then retry.";
    case 404:
      return "The resume record was not found. It may have been removed.";
    case 429:
      return "Too many requests. Please try again later.";
    default:
      return "The resume service is unavailable. Please try again.";
  }
}

export async function fetchProjectsData(
  signal?: AbortSignal
): Promise<ProjectsResponse> {
  const response = await request("/projects", { method: "GET", signal });
  if (!response.ok)
    throw new ApiError(response.status, failure(response.status));
  const data: unknown = await response.json();
  if (!isProjectsResponse(data))
    throw new ApiError(502, "Invalid project list");
  return data;
}

export function useProjects(options?: { initialData?: ProjectsResponse }) {
  return useQuery({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: ({ signal }) => fetchProjectsData(signal),
    initialData: options?.initialData,
    retry: false,
  });
}

export const PORTFOLIO_STATUS_QUERY_KEY = ["portfolio-status"];

export function publicationFailure(status: number): string {
  switch (status) {
    case 400:
      return "Add your name, headline, and introduction in the profile step before publishing. Your draft is saved.";
    case 409:
      return "Your draft changed while publishing. Refresh this preview, then publish the latest saved version.";
    case 401:
    case 403:
      return "Your session could not be verified. Sign in in another tab, then retry here.";
    case 429:
      return "Too many requests. Please try again later.";
    default:
      // 502/503 and network failures are outages, not actionable API errors.
      // Keep them generic even if a proxy includes an upstream error body.
      return "We couldn’t update publication. Please retry; your draft is saved.";
  }
}

export async function fetchPortfolioStatus(
  signal?: AbortSignal
): Promise<PortfolioStatus> {
  const response = await request("/portfolio", { method: "GET", signal });
  if (!response.ok)
    throw new ApiError(response.status, publicationFailure(response.status));
  const data: unknown = await response.json();
  if (!isPortfolioStatus(data))
    throw new ApiError(502, "Invalid publication status");
  return data;
}

export function usePortfolioStatus() {
  return useQuery({
    queryKey: PORTFOLIO_STATUS_QUERY_KEY,
    queryFn: ({ signal }) => fetchPortfolioStatus(signal),
    retry: false,
  });
}

export async function publishPortfolioRevision(
  revision: number
): Promise<PortfolioStatus> {
  const response = await request("/portfolio/publish", {
    method: "POST",
    body: JSON.stringify({ revision }),
  });
  if (!response.ok) {
    throw new ApiError(response.status, publicationFailure(response.status));
  }
  const data: unknown = await response.json();
  if (!isPortfolioStatus(data))
    throw new ApiError(502, "Invalid publication status");
  return data;
}

export function usePublishPortfolio() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: publishPortfolioRevision,
    onSuccess: (data) => {
      queryClient.setQueryData(PORTFOLIO_STATUS_QUERY_KEY, data);
    },
  });
}

export async function fetchResumeData(): Promise<ApiResume> {
  const response = await request("/resume", { method: "GET" });
  if (!response.ok)
    throw new ApiError(response.status, resumeFailure(response.status));
  return (await response.json()) as ApiResume;
}

type PatchBody = Record<string, unknown>;

async function resumePatch(path: string, body: PatchBody): Promise<unknown> {
  const response = await request(path, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw new ApiError(response.status, resumeFailure(response.status));
  return response.json();
}

async function resumeDelete(path: string): Promise<void> {
  const response = await request(path, { method: "DELETE" });
  if (!response.ok)
    throw new ApiError(response.status, resumeFailure(response.status));
}

async function resumePost(
  path: string,
  body: PatchBody,
  idempotencyKey?: string
): Promise<unknown> {
  const response = await request(path, {
    method: "POST",
    body: JSON.stringify(body),
    ...(idempotencyKey
      ? { headers: { "idempotency-key": idempotencyKey } }
      : {}),
  });
  if (!response.ok)
    throw new ApiError(response.status, resumeFailure(response.status));
  return response.json();
}

export async function updateProfile(body: PatchBody): Promise<ApiProfile> {
  const result = await resumePatch("/resume/profile", body);
  return result as ApiProfile;
}

export async function updateSkillGroup(
  id: number,
  body: { label: string }
): Promise<ApiSkillGroup> {
  const result = await resumePatch(`/resume/skills/${id}`, body);
  return result as ApiSkillGroup;
}

export async function updateSkillItem(
  id: number,
  body: { item: string }
): Promise<ApiSkillItem> {
  const result = await resumePatch(`/resume/skills/items/${id}`, body);
  return result as ApiSkillItem;
}

export async function addSkillGroup(body: {
  label: string;
  display_order?: number;
}): Promise<ApiSkillGroup> {
  const result = await resumePost("/resume/skills", body);
  return result as ApiSkillGroup;
}

export async function deleteSkillGroup(id: number): Promise<void> {
  await resumeDelete(`/resume/skills/${id}`);
}

export async function deleteSkillItem(id: number): Promise<void> {
  await resumeDelete(`/resume/skills/items/${id}`);
}

export async function addSkillItem(
  groupId: number,
  body: { item: string; display_order?: number },
  idempotencyKey: string
): Promise<ApiSkillItem> {
  const result = await resumePost(
    `/resume/skills/${groupId}/items`,
    body,
    idempotencyKey
  );
  return result as ApiSkillItem;
}

export async function updateExperience(
  id: number,
  body: PatchBody
): Promise<ApiExperience> {
  const result = await resumePatch(`/resume/experience/${id}`, body);
  return result as ApiExperience;
}

// Experience highlights live on separate endpoints: create accepts them in
// the entry payload, but edits add/patch/delete one bullet at a time.
export async function addExperienceHighlight(
  expId: number,
  body: { text: string; display_order?: number }
): Promise<unknown> {
  return resumePost(`/resume/experience/${expId}/highlights`, body);
}

export async function updateExperienceHighlight(
  id: number,
  body: { text?: string; display_order?: number }
): Promise<unknown> {
  return resumePatch(`/resume/experience/highlights/${id}`, body);
}

export async function deleteExperienceHighlight(id: number): Promise<void> {
  await resumeDelete(`/resume/experience/highlights/${id}`);
}

export function useAddExperienceHighlight() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      expId,
      body,
    }: {
      expId: number;
      body: { text: string; display_order?: number };
    }) => addExperienceHighlight(expId, body),
    onSuccess: () => refreshResume(queryClient),
  });
}

export function useUpdateExperienceHighlight() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: number;
      body: { text?: string; display_order?: number };
    }) => updateExperienceHighlight(id, body),
    onSuccess: () => refreshResume(queryClient),
  });
}

export function useDeleteExperienceHighlight() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteExperienceHighlight(id),
    onSuccess: () => refreshResume(queryClient),
  });
}

export async function deleteExperience(id: number): Promise<void> {
  await resumeDelete(`/resume/experience/${id}`);
}

export async function addExperience(body: PatchBody): Promise<ApiExperience> {
  const result = await resumePost(`/resume/experience`, body);
  return result as ApiExperience;
}

export async function updateEducation(
  id: number,
  body: PatchBody
): Promise<ApiEducation> {
  const result = await resumePatch(`/resume/education/${id}`, body);
  return result as ApiEducation;
}

export async function deleteEducation(id: number): Promise<void> {
  await resumeDelete(`/resume/education/${id}`);
}

export async function addEducation(body: PatchBody): Promise<ApiEducation> {
  const result = await resumePost(`/resume/education`, body);
  return result as ApiEducation;
}

export async function updateContact(body: PatchBody): Promise<ApiContact> {
  const result = await resumePatch("/resume/contact", body);
  return result as ApiContact;
}

export type ContactLinkBody = {
  label?: string;
  url?: string;
  display_order?: number;
};

export async function addContactLink(body: {
  label: string;
  url: string;
  display_order?: number;
}): Promise<ApiContactLink> {
  const result = await resumePost("/resume/contact/links", body);
  return result as ApiContactLink;
}

export async function updateContactLink(
  id: number,
  body: ContactLinkBody
): Promise<ApiContactLink> {
  const result = await resumePatch(`/resume/contact/links/${id}`, body);
  return result as ApiContactLink;
}

export async function deleteContactLink(id: number): Promise<void> {
  await resumeDelete(`/resume/contact/links/${id}`);
}

export function useResume(options?: { initialData?: ApiResume }) {
  return useQuery({
    queryKey: RESUME_QUERY_KEY,
    queryFn: fetchResumeData,
    initialData: options?.initialData,
  });
}

function invalidatePublicationStatus(
  queryClient: ReturnType<typeof useQueryClient>
) {
  queryClient.invalidateQueries({ queryKey: PORTFOLIO_STATUS_QUERY_KEY });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PatchBody) => updateProfile(body),
    onSuccess: (data) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => ({ ...old, profile: data })
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useAddSkillGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { label: string; display_order?: number }) =>
      addSkillGroup(body),
    onSuccess: (data) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => ({
          ...old,
          skills: [...(old?.skills ?? []), data],
        })
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useUpdateSkillGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: { label: string } }) =>
      updateSkillGroup(id, body),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => {
          const skills = (old?.skills ?? []).map((s) =>
            s.id === variables.id ? data : s
          );
          return { ...old, skills };
        }
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useUpdateSkillItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: { item: string } }) =>
      updateSkillItem(id, body),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => {
          const skills = (old?.skills ?? []).map((g) => ({
            ...g,
            items: g.items.map((i) => (i.id === variables.id ? data : i)),
          }));
          return { ...old, skills };
        }
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useDeleteSkillGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteSkillGroup(id),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => {
          const skills = (old?.skills ?? []).filter((s) => s.id !== variables);
          return { ...old, skills };
        }
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useDeleteSkillItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteSkillItem(id),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => {
          const skills = (old?.skills ?? []).map((g) => ({
            ...g,
            items: g.items.filter((i) => i.id !== variables),
          }));
          return { ...old, skills };
        }
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useAddSkillItem() {
  const queryClient = useQueryClient();
  const retryKey = useRef<{ fingerprint: string; key: string } | null>(null);
  return useMutation({
    mutationFn: ({
      groupId,
      body,
    }: {
      groupId: number;
      body: { item: string; display_order?: number };
    }) => {
      const fingerprint = JSON.stringify({ groupId, body });
      if (retryKey.current?.fingerprint !== fingerprint) {
        retryKey.current = { fingerprint, key: crypto.randomUUID() };
      }
      return addSkillItem(groupId, body, retryKey.current.key);
    },
    onSuccess: (data, variables) => {
      retryKey.current = null;
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => {
          const skills = (old?.skills ?? []).map((g) =>
            g.id === variables.groupId ? { ...g, items: [...g.items, data] } : g
          );
          return { ...old, skills };
        }
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useUpdateExperience() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: PatchBody }) =>
      updateExperience(id, body),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => {
          const experience = (old?.experience ?? []).map((e) =>
            e.id === variables.id ? data : e
          );
          return { ...old, experience };
        }
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useDeleteExperience() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteExperience(id),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => {
          const experience = (old?.experience ?? []).filter(
            (e) => e.id !== variables
          );
          return { ...old, experience };
        }
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useAddExperience() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PatchBody) => addExperience(body),
    onSuccess: (data) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => ({
          ...old,
          experience: [...(old?.experience ?? []), data],
        })
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useUpdateEducation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: PatchBody }) =>
      updateEducation(id, body),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => {
          const education = (old?.education ?? []).map((e) =>
            e.id === variables.id ? data : e
          );
          return { ...old, education };
        }
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useDeleteEducation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteEducation(id),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => {
          const education = (old?.education ?? []).filter(
            (e) => e.id !== variables
          );
          return { ...old, education };
        }
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useAddEducation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PatchBody) => addEducation(body),
    onSuccess: (data) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => ({
          ...old,
          education: [...(old?.education ?? []), data],
        })
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}
// The server proxy may wait through an API cold start (8 s initial attempt,
// 3 s pause, then a 60 s wake attempt). Keep the browser alive past that full
// window; a shorter client deadline made a successful publish look failed.
const REQUEST_TIMEOUT_MS = 80000;

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

async function request(
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const abortWithExternalSignal = () => controller.abort();
  if (externalSignal?.aborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener("abort", abortWithExternalSignal, {
      once: true,
    });
  }
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(`/api${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "online-resume-admin",
        ...init.headers,
      },
      signal: controller.signal,
      cache: "no-store",
    });
  } catch {
    throw new ApiError(502, failure(502));
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", abortWithExternalSignal);
  }
}

type UpdateProjectBody = {
  title?: string;
  summary?: string;
  technologies?: string[];
  highlights?: string[];
  repository_url?: string | null;
  demo_url?: string | null;
  display_order?: number;
};

export async function updateProject(
  slug: string,
  body: UpdateProjectBody
): Promise<Project> {
  const response = await request(`/projects/${encodeURIComponent(slug)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw new ApiError(response.status, failure(response.status));
  const result: unknown = await response.json();
  if (!isProject(result)) throw new ApiError(502, "Invalid project response");
  return result;
}

export async function deleteProject(slug: string): Promise<void> {
  const response = await request(`/projects/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
  if (!response.ok)
    throw new ApiError(response.status, failure(response.status));
  if (response.status !== 204)
    throw new ApiError(502, "Unexpected deletion response");
}

export function useUpdateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, body }: { slug: string; body: UpdateProjectBody }) =>
      updateProject(slug, body),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: PROJECTS_QUERY_KEY });
    },
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        PROJECTS_QUERY_KEY,
        (old: ProjectsResponse | undefined) =>
          old && {
            ...old,
            items: old.items
              .map((project) =>
                project.slug === variables.slug ? data : project
              )
              .sort(
                (left, right) =>
                  left.display_order - right.display_order || left.id - right.id
              ),
          }
      );
      queryClient.invalidateQueries({ queryKey: PORTFOLIO_STATUS_QUERY_KEY });
    },
  });
}

export async function uploadProjectScreenshot(
  slug: string,
  file: File
): Promise<Project> {
  const validationError = validateScreenshotFile(file);
  if (validationError) throw new ApiError(400, validationError);

  const formData = new FormData();
  formData.set("file", file);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(
      `/api/projects/${encodeURIComponent(slug)}/screenshot`,
      {
        method: "PUT",
        headers: { "X-Requested-With": "online-resume-admin" },
        body: formData,
        signal: controller.signal,
        cache: "no-store",
      }
    );
    if (!response.ok) {
      throw new ApiError(response.status, screenshotFailure(response.status));
    }
    const result: unknown = await response.json();
    if (!isProject(result)) throw new ApiError(502, "Invalid project response");
    return result;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, failure(502));
  } finally {
    clearTimeout(timeout);
  }
}

function screenshotFailure(status: number): string {
  if (status === 400) return "Upload a JPEG, PNG, WebP, or GIF image.";
  if (status === 413) return "GIFs must be 4 MB or smaller; other images 2 MB.";
  return failure(status);
}

export async function removeProjectScreenshot(slug: string): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(
      `/api/projects/${encodeURIComponent(slug)}/screenshot`,
      {
        method: "DELETE",
        headers: { "X-Requested-With": "online-resume-admin" },
        signal: controller.signal,
        cache: "no-store",
      }
    );
    if (!response.ok)
      throw new ApiError(response.status, failure(response.status));
    if (response.status !== 204) {
      throw new ApiError(502, "Unexpected screenshot removal response");
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, failure(502));
  } finally {
    clearTimeout(timeout);
  }
}

function useUpdateProjectScreenshot(
  mutationFn: (slug: string, file?: File) => Promise<Project>
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, file }: { slug: string; file?: File }) =>
      mutationFn(slug, file),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        PROJECTS_QUERY_KEY,
        (old: ProjectsResponse | undefined) =>
          old && {
            ...old,
            items: old.items.map((project) =>
              project.slug === variables.slug ? data : project
            ),
          }
      );
      queryClient.invalidateQueries({ queryKey: PORTFOLIO_STATUS_QUERY_KEY });
    },
  });
}

export function useUploadProjectScreenshot() {
  return useUpdateProjectScreenshot((slug, file) => {
    if (!file) throw new ApiError(400, "Choose an image file.");
    return uploadProjectScreenshot(slug, file);
  });
}

export function useRemoveProjectScreenshot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: removeProjectScreenshot,
    onSuccess: (_data, slug) => {
      queryClient.setQueryData(
        PROJECTS_QUERY_KEY,
        (old: ProjectsResponse | undefined) =>
          old && {
            ...old,
            items: old.items.map((project) =>
              project.slug === slug
                ? {
                    ...project,
                    screenshot_url: null,
                    screenshot_updated_at: null,
                  }
                : project
            ),
          }
      );
      queryClient.invalidateQueries({ queryKey: PORTFOLIO_STATUS_QUERY_KEY });
    },
  });
}

export function useDeleteProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) => deleteProject(slug),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: PROJECTS_QUERY_KEY });
    },
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        PROJECTS_QUERY_KEY,
        (old: ProjectsResponse | undefined) =>
          old && {
            ...old,
            items: old.items.filter((project) => project.slug !== variables),
          }
      );
      queryClient.invalidateQueries({ queryKey: PORTFOLIO_STATUS_QUERY_KEY });
    },
  });
}

type CreateProjectBody = {
  slug: string;
  title: string;
  summary: string;
  technologies: string[];
  highlights: string[];
  repository_url: string | null;
  demo_url: string | null;
  display_order: number;
};

export async function createProject(body: CreateProjectBody): Promise<Project> {
  const response = await request("/projects", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw new ApiError(response.status, failure(response.status));
  const result: unknown = await response.json();
  if (!isProject(result)) throw new ApiError(502, "Invalid project response");
  return result;
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createProject,
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: PROJECTS_QUERY_KEY });
    },
    onSuccess: async (project) => {
      queryClient.setQueryData(
        PROJECTS_QUERY_KEY,
        (old: ProjectsResponse | undefined) => {
          if (!old) return old;
          return {
            ...old,
            items: [...old.items, project].sort(
              (left, right) =>
                left.display_order - right.display_order || left.id - right.id
            ),
          };
        }
      );
      queryClient.invalidateQueries({ queryKey: PORTFOLIO_STATUS_QUERY_KEY });
      if (!queryClient.getQueryData(PROJECTS_QUERY_KEY)) {
        await queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      }
    },
  });
}

export async function reorderProjects(
  orders: { slug: string; display_order: number }[]
): Promise<void> {
  const response = await request("/projects/reorder", {
    method: "POST",
    body: JSON.stringify({ orders }),
  });
  if (!response.ok)
    throw new ApiError(response.status, failure(response.status));
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("updated" in result) ||
    result.updated !== orders.length
  ) {
    throw new ApiError(502, "Invalid reorder response");
  }
}

export function useReorderProjects() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: reorderProjects,
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: PROJECTS_QUERY_KEY });
    },
    onSuccess: (_data, orders) => {
      queryClient.setQueryData(
        PROJECTS_QUERY_KEY,
        (old: ProjectsResponse | undefined) => {
          if (!old) return old;
          const orderBySlug = new Map(
            orders.map((item) => [item.slug, item.display_order])
          );
          return {
            ...old,
            items: old.items
              .map((project) => ({
                ...project,
                display_order:
                  orderBySlug.get(project.slug) ?? project.display_order,
              }))
              .sort(
                (left, right) =>
                  left.display_order - right.display_order || left.id - right.id
              ),
          };
        }
      );
      queryClient.invalidateQueries({ queryKey: PORTFOLIO_STATUS_QUERY_KEY });
    },
  });
}

async function profileImageRequest(
  kind: ProfileImageKind,
  method: "PUT" | "DELETE",
  body?: FormData
): Promise<ApiProfile> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    PROFILE_IMAGE_REQUEST_TIMEOUT_MS
  );
  try {
    const headers: Record<string, string> = {
      "X-Requested-With": "online-resume-admin",
    };
    const path = kind === "avatar" ? AVATAR_PATH : BANNER_PATH;
    const response = await fetch(path, {
      method,
      headers,
      body,
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      let detail = resumeFailure(response.status);
      try {
        const data = await response.json();
        if (data && typeof data.detail === "string") {
          detail = data.detail;
        }
      } catch {
        // ignore
      }
      throw new ApiError(response.status, detail);
    }
    if (method === "DELETE") {
      const resume = await fetchResumeData();
      if (!resume.profile) throw new ApiError(502, "Invalid resume response");
      return resume.profile;
    }
    return (await response.json()) as ApiProfile;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, resumeFailure(502));
  } finally {
    clearTimeout(timeout);
  }
}

export function useUploadProfileImage(kind: ProfileImageKind) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      if (file.size > AVATAR_MAX_BYTES) {
        throw new ApiError(413, "Image must be 2 MB or smaller.");
      }
      const formData = new FormData();
      formData.append("file", file);
      return profileImageRequest(kind, "PUT", formData);
    },
    onSuccess: (data) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => ({
          ...(old ?? ({} as ApiResume)),
          profile: data,
        })
      );
      queryClient.invalidateQueries({ queryKey: RESUME_QUERY_KEY });
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useRemoveProfileImage(kind: ProfileImageKind) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => profileImageRequest(kind, "DELETE"),
    onSuccess: (data) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => ({
          ...(old ?? ({} as ApiResume)),
          profile: data,
        })
      );
      queryClient.invalidateQueries({ queryKey: RESUME_QUERY_KEY });
      invalidatePublicationStatus(queryClient);
    },
  });
}

export function useUpdateContact() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PatchBody) => updateContact(body),
    onSuccess: (data) => {
      queryClient.setQueryData(
        RESUME_QUERY_KEY,
        (old: ApiResume | undefined) => ({
          ...(old ?? {}),
          contact: data,
        })
      );
      invalidatePublicationStatus(queryClient);
    },
  });
}

function refreshResume(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: RESUME_QUERY_KEY });
  queryClient.invalidateQueries({ queryKey: PORTFOLIO_STATUS_QUERY_KEY });
}

export function useAddContactLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      label: string;
      url: string;
      display_order?: number;
    }) => addContactLink(body),
    onSuccess: () => refreshResume(queryClient),
  });
}

export function useUpdateContactLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: ContactLinkBody }) =>
      updateContactLink(id, body),
    onSuccess: () => refreshResume(queryClient),
  });
}

export function useDeleteContactLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteContactLink(id),
    onSuccess: () => refreshResume(queryClient),
  });
}
