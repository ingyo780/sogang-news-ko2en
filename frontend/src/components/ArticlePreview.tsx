import type { Article } from "../types";

export default function ArticlePreview({ article }: { article: Article }) {
  return (
    <article className="publication-preview">
      {article.contentBlocks.map((block, index) => {
        if (block.type === "image") {
          const image = article.images.find(
            (item) => item.id === block.imageId,
          );
          return (
            image && (
              <figure key={`image-${index}`}>
                <img src={image.url} alt={image.captionEn || ""} />
                {image.captionEn && <figcaption>{image.captionEn}</figcaption>}
              </figure>
            )
          );
        }
        const text = block.textEn || "번역 전";
        // 게시할 때처럼 링크 문단은 원문 링크 주소로 연결
        const content = block.href ? (
          <a href={block.href} target="_blank" rel="noreferrer">
            {text}
          </a>
        ) : (
          text
        );
        return block.type === "title" ? (
          <h1 key={block.id}>{content}</h1>
        ) : block.type === "subtitle" ? (
          <h2 key={block.id}>{content}</h2>
        ) : (
          <p key={block.id}>{content}</p>
        );
      })}
      <p>
        <a href={article.sourceUrl} target="_blank" rel="noreferrer">
          Original article (Korean)
        </a>
      </p>
    </article>
  );
}
