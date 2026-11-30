import { PublicDeckDetail } from "@/components/community/PublicDeckDetail";

export default async function PublicDeckPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <PublicDeckDetail slug={slug} />;
}
