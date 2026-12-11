import { ListTodo } from "lucide-react";
import type { WebModule } from "@/app/modules";
import { MyProjectTasks } from "./my-tasks";
import { routes } from "./routes";

/** Projects and their tasks, for people and their AI apps. */
export const projectsModule: WebModule = {
  id: "projects",
  name: { en: "Projects", de: "Projekte" },
  description: {
    en: "Projects with tasks, comments and a history of every change. AI apps read and change them for their person, and every change can be undone.",
    de: "Projekte mit Aufgaben, Kommentaren und dem Verlauf jeder Änderung. KI-Apps lesen und ändern sie für ihre Person, und jede Änderung lässt sich rückgängig machen.",
  },
  routes,
  nav: [{ to: "/projects", label: { en: "Projects", de: "Projekte" }, order: 15, shortcut: "j" }],
  tasks: [{ id: "projects", Component: MyProjectTasks }],
  agenda: [{ source: "projects", name: { en: "Projects", de: "Projekte" }, icon: ListTodo }],
};
