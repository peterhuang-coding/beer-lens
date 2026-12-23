// Optional, offline macOS Vision helper. stdin = image, stdout = OCR boxes only.
// Normalized (x,y) coordinates use a top-left origin inside each detected card.
#import <Vision/Vision.h>
#import <ImageIO/ImageIO.h>

static NSArray *readLines(CGImageRef image, BOOL chinese) {
    VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
    request.recognitionLanguages = chinese ? @[@"zh-Hans", @"en-US"] : @[@"en-US"];
    request.usesLanguageCorrection = !chinese;
    VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
    if (![handler performRequests:@[request] error:nil]) return @[];
    NSMutableArray *lines = [NSMutableArray array];
    for (VNRecognizedTextObservation *o in request.results) {
        VNRecognizedText *t = [o topCandidates:1].firstObject;
        if (!t || t.string.length > 140) continue;
        CGRect b = o.boundingBox;
        [lines addObject:@{@"x": @(b.origin.x), @"y": @(1-CGRectGetMaxY(b)), @"text": t.string}];
    }
    return lines;
}

static CGImageRef enlarge(CGImageRef cell) {
    size_t w = MIN(1440, MAX(720,CGImageGetWidth(cell)*3));
    size_t h = w*CGImageGetHeight(cell)/CGImageGetWidth(cell);
    CGColorSpaceRef gray = CGColorSpaceCreateDeviceGray();
    CGContextRef ctx = CGBitmapContextCreate(NULL,w,h,8,w,gray,kCGImageAlphaNone);
    CGColorSpaceRelease(gray);
    if (!ctx) return NULL;
    CGContextSetInterpolationQuality(ctx,kCGInterpolationHigh);
    CGContextDrawImage(ctx,CGRectMake(0,0,w,h),cell);
    CGImageRef scaled = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    return scaled;
}

int main(void) { @autoreleasepool {
    NSData *data = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
    CGImageSourceRef src = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    if (!src) return 1;
    NSDictionary *opts = @{(id)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
                           (id)kCGImageSourceCreateThumbnailWithTransform: @YES,
                           (id)kCGImageSourceThumbnailMaxPixelSize: @3200};
    CGImageRef image = CGImageSourceCreateThumbnailAtIndex(src,0,(__bridge CFDictionaryRef)opts);
    CFRelease(src);
    if (!image) return 1;
    size_t width = CGImageGetWidth(image), height = CGImageGetHeight(image);
    VNDetectRectanglesRequest *rects = [VNDetectRectanglesRequest new];
    rects.maximumObservations = 50;
    rects.minimumSize = 0.04;
    rects.minimumAspectRatio = 0.23;
    rects.minimumConfidence = 0.55;
    rects.quadratureTolerance = 18;
    VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
    if (![handler performRequests:@[rects] error:nil]) return 1;
    NSMutableArray *cards = [NSMutableArray array];
    for (VNRectangleObservation *o in rects.results) { @autoreleasepool {
        CGRect b = VNImageRectForNormalizedRect(o.boundingBox,width,height);
        CGFloat ratio = b.size.width/b.size.height;
        if (ratio<1.65 || ratio>3 || b.size.width<150) continue;
        if (cards.count >= 32) return 1;
        b.origin.y = height-CGRectGetMaxY(b);
        CGImageRef card = CGImageCreateWithImageInRect(image,b);
        if (!card) continue;
        CGImageRef large = enlarge(card);
        if (large) {
            NSArray *en = readLines(large,NO);
            NSArray *zh = readLines(large,YES);
            NSArray *small = readLines(card,YES);
            [cards addObject:@[en,zh,small]];
            CGImageRelease(large);
        }
        CGImageRelease(card);
    }}
    CGImageRelease(image);
    NSData *json = [NSJSONSerialization dataWithJSONObject:cards options:0 error:nil];
    if (!json) return 1;
    [[NSFileHandle fileHandleWithStandardOutput] writeData:json];
    return 0;
}}
