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
        return block.type === "title" ? (
          <h1 key={block.id}>{block.textEn || "번역 전"}</h1>
        ) : block.type === "subtitle" ? (
          <h2 key={block.id}>{block.textEn || "번역 전"}</h2>
        ) : (
          <p key={block.id}>{block.textEn || "번역 전"}</p>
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
