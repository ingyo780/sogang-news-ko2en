<?php
if (!defined('ABSPATH')) { exit; }

add_action('after_setup_theme', function () {
    add_theme_support('title-tag');
    add_theme_support('post-thumbnails');
    add_theme_support('html5', array('search-form', 'gallery', 'caption', 'style', 'script'));
    add_image_size('newsroom-card', 500, 310, true);
});

add_action('wp_enqueue_scripts', function () {
    wp_enqueue_style('sogang-newsroom', get_stylesheet_uri(), array(), filemtime(get_stylesheet_directory() . '/style.css'));
});

function sogang_newsroom_excerpt() {
    if (has_excerpt()) { return get_the_excerpt(); }
    $content = preg_replace('/<(?:br\b[^>]*|\/p|\/h[1-6]|\/figcaption|\/figure)>/i', ' ', get_the_content());
    return html_entity_decode(wp_strip_all_tags($content), ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

add_action('pre_get_posts', function ($query) {
    if (!is_admin() && $query->is_main_query() && ($query->is_home() || $query->is_archive() || $query->is_search())) {
        $query->set('post_type', 'post');
        $query->set('posts_per_page', 10);
        $query->set('orderby', array('date' => 'DESC', 'ID' => 'DESC'));
    }
});

function sogang_newsroom_categories() {
    return array('sogang-news' => 'Sogang News', 'sogang-people' => 'Sogang People', 'research-highlights' => 'Research Highlights');
}
function sogang_newsroom_category_tabs() {
    $all = home_url('/');
    if (is_search()) { $all = add_query_arg('s', get_search_query(), $all); }
    echo '<nav class="category-tabs" aria-label="News categories">';
    echo '<a' . ((!is_category() && !get_query_var('cat')) ? ' aria-current="page"' : '') . ' href="' . esc_url($all) . '">All News</a>';
    foreach (sogang_newsroom_categories() as $slug => $label) {
        $term = get_term_by('slug', $slug, 'category');
        if (!$term) { echo '<span>' . esc_html($label) . '</span>'; continue; }
        $url = get_category_link($term->term_id);
        if (is_search()) { $url = add_query_arg('s', get_search_query(), $url); }
        echo '<a' . ((is_category($term->term_id) || (int)get_query_var('cat') === (int)$term->term_id) ? ' aria-current="page"' : '') . ' href="' . esc_url($url) . '">' . esc_html($label) . '</a>';
    }
    echo '</nav>';
}
