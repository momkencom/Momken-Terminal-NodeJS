import { Suspense } from "react";
import AdminLoginForm from "@/components/login-form";

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-svh bg-background" />}>
      <AdminLoginForm />
    </Suspense>
  );
}
