import { AuthPage } from "@/components/auth-page";

export const metadata = { title: "Sign in" };

export default async function Login({ searchParams }: { searchParams: Promise<{ created?: string }> }) {
  const { created } = await searchParams;
  return <AuthPage mode="login" created={created === "1"} />;
}
