import { useQuery } from "@tanstack/react-query";
import { getPostCategories } from "@/actions/post-categories";

export function usePostCategories(locale: string) {
  return useQuery({
    queryKey: ["post-categories", locale],
    queryFn: () => getPostCategories(locale),
  });
}
