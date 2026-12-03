import { ServiceDetail } from "@/components/service-detail";

export const metadata = { title: "Service" };

export default async function ServicePage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string; serviceId: string }>;
  searchParams: Promise<{ view?: string; deployment?: string }>;
}) {
  const [{ projectId, serviceId }, { view, deployment }] = await Promise.all([params, searchParams]);
  const section = view === "logs" || view === "settings" ? view : "deployments";
  return <ServiceDetail key={`${projectId}/${serviceId}`} projectId={projectId} serviceId={serviceId} view={section} selectedDeployment={deployment} />;
}
