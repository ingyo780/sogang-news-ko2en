<?php
if (!defined('ABSPATH')) { exit; }
get_header();
?>
<main id="main" class="container main">
<?php while (have_posts()) : the_post(); ?>
    <article>
        <header class="article-header">
            <h1><?php the_title(); ?></h1>
            <time datetime="<?php echo esc_attr(get_the_date('c')); ?>"><?php echo esc_html(get_the_date('Y.m.d')); ?></time>
        </header>
        <div class="article-body"><?php the_content(); ?></div>
    </article>
<?php endwhile; ?>
    <a class="back-link" href="<?php echo esc_url(home_url('/')); ?>">Back to news</a>
</main>
<?php get_footer(); ?>
