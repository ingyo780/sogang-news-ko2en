import { Navigate, useParams } from "react-router";

export default function ArticlePage() {
  const { id } = useParams();
  return (
    <Navigate
      to={id ? `/translate?ids=${encodeURIComponent(id)}` : "/translate"}
      replace
    />
  );
}
