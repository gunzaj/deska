import { Suspense } from "react";
import { TaskAllPage } from "@/components/pages/tasks";

export const metadata = { title: "All Tasks" };

export default function Page() {
  return <Suspense><TaskAllPage /></Suspense>;
}
