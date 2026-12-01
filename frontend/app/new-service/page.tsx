import { DeploymentForm } from "@/components/deployment-form";
import { Workspace } from "@/components/workspace";

export const metadata = { title: "New deployment" };

export default function NewService() {
  return <Workspace section="deploy"><DeploymentForm /></Workspace>;
}
