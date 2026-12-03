import { Routes, Route } from "react-router";
import Layout from "./components/Layout";
import MainPage from "./pages/MainPage";
import NotFoundPage from "./pages/NotFoundPage";
import ArticlePage from "./pages/ArticlePage";
import ReviewListPage from "./pages/ReviewListPage";
import PublicationsPage from "./pages/PublicationsPage";
import TranslationWorkspacePage from "./pages/TranslationWorkspacePage";

function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<MainPage />} />
        <Route path="/articles/:id" element={<ArticlePage />} />
        <Route path="/translate" element={<TranslationWorkspacePage />} />
        <Route path="/review" element={<ReviewListPage />} />
        <Route path="/publications" element={<PublicationsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export default App;
