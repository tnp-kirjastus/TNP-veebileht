import { LayoutFull } from "@/components/layout";
import { Skeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <LayoutFull>
      <section className="py-[28px]">
        <div className="max-w-[1320px] mx-auto px-[28px] max-[760px]:px-[18px]">
          <Skeleton className="h-[64px] w-[240px] max-w-full" />
        </div>
      </section>
      {[0, 1, 2].map((section) => (
        <section key={section} className={`py-[42px] border-b border-line ${section % 2 ? "bg-white" : ""}`}>
          <div className="max-w-[1320px] mx-auto px-[28px] max-[760px]:px-[18px]">
            <div className="flex justify-between items-end gap-5 mb-[22px]">
              <div className="w-full max-w-[420px]">
                <Skeleton className="h-[28px] w-[260px] max-w-full" />
                <Skeleton className="h-[16px] w-[120px] mt-2" />
              </div>
              <Skeleton className="h-[18px] w-[90px]" />
            </div>
            <div className="grid grid-cols-5 gap-[18px] max-[1120px]:grid-cols-3 max-[640px]:grid-cols-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="py-[40px] px-5">
                  <Skeleton className="aspect-[3/4] w-[75%] mx-auto" />
                  <Skeleton className="h-[22px] w-3/4 mt-6" />
                  <Skeleton className="h-[16px] w-1/2 mt-2" />
                  <Skeleton className="h-[20px] w-1/3 mt-2" />
                </div>
              ))}
            </div>
          </div>
        </section>
      ))}
    </LayoutFull>
  );
}
