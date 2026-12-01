import { Workspace } from "@/components/workspace";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <Workspace section="projects">{children}</Workspace>;
}
