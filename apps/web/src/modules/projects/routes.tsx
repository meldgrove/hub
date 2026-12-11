import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { moduleRoute, requireRole } from "@/routes/app";
import { EditProjectPage, NewProjectPage } from "./project-form";
import { ProjectPage } from "./project-page";
import { ProjectsPage } from "./projects-page";
import { TaskPage } from "./task-page";

/** Every page of Projects: "not found" while the module is turned off. */
const projectsRoute = moduleRoute("projects");

const listRoute = createRoute({
  getParentRoute: () => projectsRoute,
  path: "/projects",
  beforeLoad: requireRole("member"),
  component: ProjectsPage,
});

const newRoute = createRoute({
  getParentRoute: () => projectsRoute,
  path: "/projects/new",
  beforeLoad: requireRole("member"),
  component: NewProjectPage,
});

const taskRoute = createRoute({
  getParentRoute: () => projectsRoute,
  path: "/projects/tasks/$ref",
  beforeLoad: requireRole("member"),
  component: function TaskRoute() {
    const { ref } = taskRoute.useParams();
    return <TaskPage key={ref} taskRef={ref} />;
  },
});

const projectRoute = createRoute({
  getParentRoute: () => projectsRoute,
  path: "/projects/$ref",
  beforeLoad: requireRole("member"),
  component: function ProjectRoute() {
    const { ref } = projectRoute.useParams();
    return <ProjectPage key={ref} projectRef={ref} />;
  },
});

const editRoute = createRoute({
  getParentRoute: () => projectsRoute,
  path: "/projects/$ref/edit",
  beforeLoad: requireRole("member"),
  component: function EditRoute() {
    const { ref } = editRoute.useParams();
    return <EditProjectPage key={ref} projectRef={ref} />;
  },
});

export const routes: AnyRoute[] = [
  projectsRoute.addChildren([listRoute, newRoute, taskRoute, projectRoute, editRoute]),
];
