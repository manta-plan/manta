// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import {
  LuEllipsis,
  LuFolder,
  LuFolderPlus,
  LuInfo,
  LuPencil,
  LuRotateCw,
  LuTrash2,
  LuTriangleAlert,
} from "react-icons/lu";
import { Menu } from "@base-ui/react/menu";
import { Link } from "wouter";
import { ApiError } from "../../../api/manta";
import { deleteProject } from "../api";
import type { ProjectResponse } from "../api";
import { useProjectReadiness, useProjects, useProjectsCache } from "../lib/home-data";
import { useAppStore } from "../store";
import { PrepareProgress } from "../components/prepare-progress";
import { ProjectInfoDialog } from "../components/project-info-dialog";
import { HomeSectionFrame } from "../components/home-primitives";
import { SectionHeader } from "../components/section-header";
import { ConfirmDialog } from "../../../components/confirm-dialog";
import { SidebarSkeletonBlock } from "../../../components/element-states";

// The beta gives every tester one project, with the example data copied in: creating and
// removing projects is off until a project can choose its data.
const PROJECTS_LOCKED_REASON = "Disabled during the beta: every tester gets one project.";

const exampleProjectNames = new Set(["croatia & slovenia future energy plan", "example project"]);

const projectsGrid = "grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3";
const cardBody = "flex min-h-[104px] min-w-0 flex-col gap-3 p-4";

function ProjectsSkeleton() {
  return (
    <div role="status" aria-label="Loading projects" className={projectsGrid}>
      <div className="border-surface-700 bg-surface-800 min-w-0 rounded-lg border">
        <div className={cardBody}>
          <SidebarSkeletonBlock className="h-[22px] w-[22px]" />
          <div>
            <SidebarSkeletonBlock className="my-[3px] h-[13px] w-2/3" />
            <SidebarSkeletonBlock className="mt-[5px] mb-[3px] h-[11px] w-1/2" />
          </div>
        </div>
      </div>
    </div>
  );
}

function ProjectsError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="border-surface-600 flex min-h-64 flex-col items-center justify-center gap-2 border-y border-dashed px-6 text-center"
    >
      <LuTriangleAlert size={18} className="text-warn-500" />
      <h2 className="text-surface-100 text-[14px] font-medium">Couldn't load your projects</h2>
      <p className="text-surface-400 max-w-sm text-[12px] leading-5">{error}</p>
      <button
        type="button"
        onClick={onRetry}
        className="border-surface-600 bg-surface-800 text-surface-200 hover:bg-surface-700 focus-visible:border-accent-500 mt-1 flex h-8 items-center gap-1.5 rounded border px-3 text-[12px] font-medium outline-none"
      >
        <LuRotateCw size={13} />
        Try again
      </button>
    </div>
  );
}

function ProjectCard({
  project,
  removing,
  onInfo,
  onRename,
  onRemove,
}: {
  project: ProjectResponse;
  removing: boolean;
  onInfo: () => void;
  onRename: () => void;
  onRemove: () => void;
}) {
  const readiness = useProjectReadiness(project.uuid);
  const preparing = readiness.status === "loading";
  const details = (
    <>
      <LuFolder size={22} className="text-navigation" />
      <div className="min-w-0">
        <div className="text-surface-50 line-clamp-3 text-[13px] font-medium wrap-anywhere">
          {project.name}
        </div>
        <div
          className="text-surface-400 mt-0.5 truncate text-[11px]"
          title={new Date(project.updated_at).toLocaleString()}
        >
          {preparing
            ? "Preparing the project's data…"
            : `Edited ${new Date(project.updated_at).toLocaleString()}`}
        </div>
      </div>
    </>
  );
  const announcement = {
    loading: `Preparing ${project.name}`,
    ready: `${project.name} is ready to open`,
    error: `Could not prepare ${project.name}. You can retry or open it anyway`,
  }[readiness.status];
  return (
    <div
      data-tour={
        exampleProjectNames.has(project.name.toLowerCase()) ? "example-project" : undefined
      }
      className="group border-surface-700 bg-surface-800 hover:border-accent-500 relative min-w-0 rounded-lg border transition-colors"
    >
      <span role="status" className="sr-only">
        {announcement}
      </span>
      {preparing ? (
        <div aria-busy="true" className={cardBody}>
          {details}
          <PrepareProgress label={`Preparing ${project.name}`} />
        </div>
      ) : (
        <>
          <Link href={`/project/${project.uuid}`} className={cardBody}>
            {details}
          </Link>
          {readiness.status === "error" && (
            <div className="text-warn-500 flex items-center gap-2 px-4 pb-3 text-[11px]">
              <LuTriangleAlert size={12} />
              <span className="min-w-0 flex-1 truncate" title={readiness.error}>
                Couldn't prepare the data. Opening may take longer.
              </span>
              <button
                type="button"
                onClick={readiness.retry}
                className="text-surface-200 hover:text-surface-50 font-medium underline outline-none"
              >
                Retry
              </button>
            </div>
          )}
        </>
      )}
      <Menu.Root>
        <Menu.Trigger
          aria-label={`Open actions for ${project.name}`}
          title="Actions"
          disabled={removing}
          className="text-surface-400 hover:bg-surface-700 hover:text-surface-50 absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded opacity-0 outline-none group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-50"
        >
          <LuEllipsis size={16} />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="outline-none" sideOffset={4} align="end">
            <Menu.Popup className="border-surface-600 bg-surface-800 text-surface-100 min-w-[200px] rounded-md border py-1 text-[13px] shadow-2xl shadow-black/50 outline-none">
              <Menu.Item
                onClick={onInfo}
                className="data-[highlighted]:bg-accent-600 flex cursor-default items-center gap-2 px-3 py-1.5 outline-none data-[highlighted]:text-white"
              >
                <LuInfo size={14} />
                <span>Info</span>
              </Menu.Item>
              <Menu.Item
                onClick={onRename}
                className="data-[highlighted]:bg-accent-600 flex cursor-default items-center gap-2 px-3 py-1.5 outline-none data-[highlighted]:text-white"
              >
                <LuPencil size={14} />
                <span>Rename</span>
              </Menu.Item>
              <Menu.Item
                onClick={onRemove}
                disabled
                title={PROJECTS_LOCKED_REASON}
                className="text-surface-500 flex cursor-not-allowed items-center gap-2 px-3 py-1.5 outline-none"
              >
                <LuTrash2 size={14} />
                <span>Remove</span>
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

export function ProjectsSection() {
  const projects = useProjects();
  const projectsCache = useProjectsCache();
  const openNewProjectDrawer = useAppStore((s) => s.openNewProjectDrawer);
  const openRenameProjectDrawer = useAppStore((s) => s.openRenameProjectDrawer);
  const removeProject = useAppStore((s) => s.removeProject);
  const setStatusMessage = useAppStore((s) => s.setStatusMessage);
  const [projectInfo, setProjectInfo] = useState<ProjectResponse | null>(null);
  const [removingProjectId, setRemovingProjectId] = useState<string | null>(null);
  const [projectToRemove, setProjectToRemove] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const confirmRemoveProject = async () => {
    if (!projectToRemove) return;
    const { id: projectId, name: projectName } = projectToRemove;
    setRemovingProjectId(projectId);
    try {
      try {
        await deleteProject(projectId);
      } catch (error) {
        // A 404 means the backend no longer has it, so only the local copy is left to clear.
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
      await removeProject(projectId);
      projectsCache.remove(projectId);
      setStatusMessage(`${projectName} was removed.`);
      setProjectToRemove(null);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : `Could not remove ${projectName}.`);
    } finally {
      setRemovingProjectId(null);
    }
  };

  return (
    <HomeSectionFrame>
      <SectionHeader
        title="Projects"
        description="Energy system models you own or collaborate on."
        action={
          <button
            onClick={openNewProjectDrawer}
            disabled
            title={PROJECTS_LOCKED_REASON}
            className="bg-surface-700 text-surface-500 flex h-8 cursor-not-allowed items-center gap-1.5 rounded px-3 text-[12px] font-medium"
          >
            <LuFolderPlus size={14} />
            New Project
          </button>
        }
      />

      {projects.status === "loading" ? (
        <ProjectsSkeleton />
      ) : projects.status === "error" ? (
        <ProjectsError error={projects.error} onRetry={projects.retry} />
      ) : projects.data.length === 0 ? (
        <div className="border-surface-600 flex min-h-64 flex-col items-center justify-center border-y border-dashed px-6 text-center">
          <div className="bg-navigation-fill/15 text-navigation flex h-10 w-10 items-center justify-center rounded-full">
            <LuFolder size={18} />
          </div>
          <h2 className="text-surface-100 mt-3 text-[14px] font-medium">No projects yet</h2>
          <p className="text-surface-400 mt-1 max-w-sm text-[12px] leading-5">
            Create a project to explore its data.
          </p>
          <button
            onClick={openNewProjectDrawer}
            disabled
            title={PROJECTS_LOCKED_REASON}
            className="bg-surface-700 text-surface-500 mt-4 flex h-8 cursor-not-allowed items-center gap-1.5 rounded px-3 text-[12px] font-medium"
          >
            <LuFolderPlus size={14} />
            New Project
          </button>
        </div>
      ) : (
        <div className={projectsGrid}>
          {projects.data.map((project) => (
            <ProjectCard
              key={project.uuid}
              project={project}
              removing={removingProjectId === project.uuid}
              onInfo={() => setProjectInfo(project)}
              onRename={() =>
                openRenameProjectDrawer({
                  id: project.uuid,
                  name: project.name,
                  description: project.description ?? undefined,
                })
              }
              onRemove={() => setProjectToRemove({ id: project.uuid, name: project.name })}
            />
          ))}
        </div>
      )}
      <ProjectInfoDialog project={projectInfo} onClose={() => setProjectInfo(null)} />
      <ConfirmDialog
        open={Boolean(projectToRemove)}
        onOpenChange={(open) => !open && !removingProjectId && setProjectToRemove(null)}
        title="Remove Project"
        description={projectToRemove ? `Remove ${projectToRemove.name}?` : ""}
        onConfirm={() => void confirmRemoveProject()}
        isConfirming={Boolean(removingProjectId)}
      />
    </HomeSectionFrame>
  );
}
