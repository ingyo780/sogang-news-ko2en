import { Routes, Route } from "react-router";
import Layout from "./components/Layout";
import MainPage from "./pages/MainPage";
import NotFoundPage from "./pages/NotFoundPage";
import ArticlePage from "./pages/ArticlePage";
import ReviewListPage from "./pages/ReviewListPage";
import PublicationsPage from "./pages/PublicationsPage";
import TranslationWorkspacePage from "./pages/TranslationWorkspacePage";
import AuthProvider from "./auth/AuthProvider";
import RequireAuth from "./auth/RequireAuth";
import LoginPage from "./pages/LoginPage";

function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<Layout />}>
            <Route path="/" element={<MainPage />} />
            <Route path="/articles/:id" element={<ArticlePage />} />
            <Route path="/translate" element={<TranslationWorkspacePage />} />
            <Route path="/review" element={<ReviewListPage />} />
            <Route path="/publications" element={<PublicationsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </AuthProvider>
  );
}

export default App;
