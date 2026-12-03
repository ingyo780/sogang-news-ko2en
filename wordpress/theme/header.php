<?php if (!defined('ABSPATH')) { exit; } ?>
<!doctype html>
<html <?php language_attributes(); ?>>
<head>
    <meta charset="<?php bloginfo('charset'); ?>">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <?php wp_head(); ?>
</head>
<body <?php body_class(); ?>>
<?php wp_body_open(); ?>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
    <div class="container header-inner">
        <a class="brand" href="<?php echo esc_url(home_url('/')); ?>">SOGANG UNIVERSITY<small>ENGLISH NEWSROOM</small></a>
        <nav class="header-links" aria-label="Main navigation">
            <a href="<?php echo esc_url(home_url('/')); ?>">News</a>
            <span class="test-label">Test website</span>
        </nav>
    </div>
</header>
<div class="hero"><div class="container"><p>SG Newsroom</p></div></div>
<div class="breadcrumbs"><div class="container"><a href="<?php echo esc_url(home_url('/')); ?>">SG Newsroom</a><span>/</span>Media Center<span>/</span>News</div></div>
