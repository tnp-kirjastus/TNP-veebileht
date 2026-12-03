import { LayoutContained } from "@/components/layout";
import { Skeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <LayoutContained>
      <section className="grid grid-cols-[1fr_1fr] gap-12 py-[10px] pb-[50px] items-stretch max-[900px]:grid-cols-1">
        <div className="grid place-items-center bg-soft px-10 py-[60px] max-[900px]:py-8 max-[600px]:px-6 max-[600px]:py-[30px]">
          <Skeleton className="aspect-[3/4] w-[60%] max-w-[340px]" />
        </div>
        <div className="flex flex-col justify-center gap-4">
          <Skeleton className="h-[16px] w-[260px] max-w-full" />
          <Skeleton className="h-[48px] w-[80%]" />
          <Skeleton className="h-[22px] w-[200px]" />
          <Skeleton className="h-[34px] w-[140px]" />
          <Skeleton className="h-[48px] w-[220px] mt-2" />
          <Skeleton className="h-[80px] w-full max-w-[520px]" />
        </div>
      </section>
    </LayoutContained>
  );
}
