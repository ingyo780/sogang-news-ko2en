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
    }
});
