<?php
// Run through the WordPress container CLI; never from a public web directory.
require '/var/www/html/wp-load.php';
if (!is_blog_installed()) {
    fwrite(STDERR, "Complete the local WordPress installation at /wp-admin/install.php first.\n");
    exit(1);
}
if (!wp_get_theme('sogang-newsroom')->exists()) {
    fwrite(STDERR, "The sogang-newsroom theme mount is missing. Recreate the WordPress container.\n");
    exit(1);
}
switch_theme('sogang-newsroom');
update_option('blogname', 'Sogang Newsroom');
update_option('blogdescription', 'Local English news publishing test');
update_option('show_on_front', 'posts');
update_option('posts_per_page', 10);
update_option('timezone_string', 'Asia/Seoul');
update_option('default_comment_status', 'closed');
update_option('default_ping_status', 'closed');
foreach (array('sogang-news' => 'Sogang News', 'sogang-people' => 'Sogang People', 'research-highlights' => 'Research Highlights') as $slug => $name) {
    if (!get_term_by('slug', $slug, 'category')) {
        $created = wp_insert_term($name, 'category', array('slug' => $slug));
        if (is_wp_error($created)) { fwrite(STDERR, "Could not initialize newsroom categories.\n"); exit(1); }
    }
}
echo "Activated Sogang Newsroom Test theme.\n";
