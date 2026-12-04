<?php
if (!defined('ABSPATH')) { exit; }
get_header();
global $wp_query;
?>
<main id="main" class="container main">
    <h1 class="page-title"><?php echo is_search() ? 'Search results' : 'News'; ?></h1>
    <?php sogang_newsroom_category_tabs(); ?>
    <div class="list-toolbar">
        <span class="post-count"><?php echo esc_html(number_format_i18n($wp_query->found_posts)); ?> posts in total</span>
        <form class="search-form" method="get" action="<?php echo esc_url(home_url('/')); ?>">
            <?php if (get_query_var('cat')) : ?><input type="hidden" name="cat" value="<?php echo esc_attr((int)get_query_var('cat')); ?>"><?php endif; ?>
            <label class="screen-reader-text" for="news-search">Search news</label>
            <input id="news-search" type="search" name="s" value="<?php echo esc_attr(get_search_query()); ?>" placeholder="Search news">
            <button type="submit">Search</button>
        </form>
    </div>
    <?php if (have_posts()) : ?>
        <ul class="news-list">
        <?php while (have_posts()) : the_post(); ?>
            <li class="news-row"><a class="news-card" href="<?php the_permalink(); ?>">
                <?php if (has_post_thumbnail()) : ?>
                    <?php the_post_thumbnail('newsroom-card', array('class' => 'news-thumbnail', 'alt' => '')); ?>
                <?php else : ?><span class="news-thumbnail no-thumbnail">Sogang News</span><?php endif; ?>
                <div>
                    <h2><?php the_title(); ?></h2>
                    <p class="news-excerpt"><?php echo esc_html(wp_trim_words(sogang_newsroom_excerpt(), 42)); ?></p>
                    <time datetime="<?php echo esc_attr(get_the_date('c')); ?>"><?php echo esc_html(get_the_date('Y.m.d')); ?></time>
                </div>
            </a></li>
        <?php endwhile; ?>
        </ul>
        <nav class="pagination" aria-label="News pages"><?php echo wp_kses_post(paginate_links(array('prev_text' => 'Previous', 'next_text' => 'Next'))); ?></nav>
    <?php else : ?><p class="empty">No news articles found.</p><?php endif; ?>
</main>
<?php get_footer(); ?>
