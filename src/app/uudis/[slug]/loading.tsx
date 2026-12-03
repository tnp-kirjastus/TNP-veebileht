import { LayoutContained } from "@/components/layout";
import { Skeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <LayoutContained>
      <section className="py-[20px]">
        <Skeleton className="h-[16px] w-[260px] max-w-full" />
      </section>
      <article className="py-12 max-w-[860px] mx-auto">
        <Skeleton className="h-[14px] w-[140px]" />
        <Skeleton className="h-[48px] w-[80%] mt-4" />
        <Skeleton className="aspect-[16/9] w-full mt-8" />
        <div className="grid gap-3 mt-8">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[18px] w-full" />
          ))}
        </div>
      </article>
    </LayoutContained>
  );
}
