import { ProjectDetail } from "@/components/project-detail";

export const metadata = { title: "Project" };

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ProjectDetail key={projectId} projectId={projectId} />;
}
