import { AuthPage } from "@/components/auth-page";

export const metadata = { title: "Create an account" };

export default function SignUp() {
  return <AuthPage mode="signup" />;
}
