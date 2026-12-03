import { LayoutFull, Shell } from "@/components/layout";
import { Skeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <LayoutFull>
      <Shell>
        <section className="py-[28px]">
          <Skeleton className="h-[64px] w-[260px] max-w-full" />
        </section>
        <section className="py-[28px] border-b border-line">
          <div className="flex flex-wrap gap-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-[38px] w-[96px]" />
            ))}
          </div>
        </section>
        <div className="grid grid-cols-5 gap-[18px] py-10 max-[1120px]:grid-cols-3 max-[640px]:grid-cols-2">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="py-[40px] px-5">
              <Skeleton className="aspect-[3/4] w-[75%] mx-auto" />
              <Skeleton className="h-[22px] w-3/4 mt-6" />
              <Skeleton className="h-[16px] w-1/2 mt-2" />
              <Skeleton className="h-[20px] w-1/3 mt-2" />
            </div>
          ))}
        </div>
      </Shell>
    </LayoutFull>
  );
}
