import { LayoutContained } from "@/components/layout";
import { Skeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <LayoutContained>
      <section className="py-[50px] border-b border-line">
        <Skeleton className="h-[16px] w-[220px]" />
      </section>
      <section className="py-16 max-w-3xl mx-auto min-h-[55vh] flex flex-col justify-center">
        <div className="text-center grid gap-4 justify-items-center">
          <Skeleton className="h-[16px] w-[180px]" />
          <Skeleton className="h-[56px] w-[320px] max-w-full" />
          <Skeleton className="h-[22px] w-[140px]" />
          <Skeleton className="h-[18px] w-[260px]" />
        </div>
      </section>
    </LayoutContained>
  );
}
