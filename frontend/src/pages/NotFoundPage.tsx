import { Link } from "react-router";

function NotFoundPage() {
  return (
    <section>
      <h1>페이지를 찾을 수 없어요</h1>
      <Link to="/">메인으로 돌아가기</Link>
    </section>
  );
}

export default NotFoundPage;