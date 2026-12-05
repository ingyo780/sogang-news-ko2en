import { Link } from "react-router";

function NotFoundPage() {
  return (
    <main id="main-content" tabIndex={-1} className="not-found panel">
      <h1>페이지를 찾을 수 없어요</h1>
      <Link className="button-link" to="/">메인으로 돌아가기</Link>
    </main>
  );
}

export default NotFoundPage;
