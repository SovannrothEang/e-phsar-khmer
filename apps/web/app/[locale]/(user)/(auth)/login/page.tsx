import { LoginForm } from "@/components/auth/LoginForm";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Login",
  description: "PhsarKhmer marketplace",
};
export default function LoginPage() {
  return <LoginForm />;
}
